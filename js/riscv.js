// ===== ENSAMBLADOR RV32I (texto -> palabras de 32 bits) =====
const R_T = { add: [0, 0], sub: [0x20, 0], and: [0, 7], or: [0, 6], xor: [0, 4], slt: [0, 2], sltu: [0, 3], sll: [0, 1], srl: [0, 5], sra: [0x20, 5] };
const I_T = { addi: 0, andi: 7, ori: 6, xori: 4, slti: 2, sltiu: 3, sltui: 3 }; // sltui: nombre usado en las diapositivas
const SH_T = { slli: [0, 1], srli: [0, 5], srai: [0x20, 5] };
const B_T = { beq: 0, bne: 1, blt: 4, bge: 5, bltu: 6, bgeu: 7 };
// Cargas y almacenamientos (diapositiva 02 L/S): funct3 = tamaño + signo
const LD_T = { lb: 0, lh: 1, lw: 2, lbu: 4, lhu: 5 };
const ST_T = { sb: 0, sh: 1, sw: 2 };


function ensamblar(asm) {
  const lines = asm.split('\n').map(l => l.split('#')[0].trim()).filter(Boolean);
  const labels = {}, insts = [];
  lines.forEach(l => l.endsWith(':') ? labels[l.slice(0, -1)] = insts.length * 4 : insts.push(l));
  const reg = x => { const n = +String(x).replace(/^x/, ''); if (!(n >= 0 && n < 32)) throw new Error('Registro inválido: ' + x); return n; };
  const num = v => {
    const n = Number(v);
    if (!Number.isFinite(n) || !Number.isInteger(n)) throw new Error('Número inválido: ' + v);
    return n;
  };
  const branchOff = (target, pc) => {
    const off = target in labels ? labels[target] - pc : num(target);
    if (off < -4096 || off > 4094 || (off & 1)) throw new Error('Desplazamiento de salto inválido: ' + target);
    return off;
  };

  return insts.map((l, i) => {
    const [op, ...a] = l.split(/[\s,()]+/).filter(Boolean), pc = i * 4;
    if (R_T[op]) {
      const [f7, f3] = R_T[op];
      return ((f7 << 25) | (reg(a[2]) << 20) | (reg(a[1]) << 15) | (f3 << 12) | (reg(a[0]) << 7) | 0x33) >>> 0;
    }
    if (op in I_T) {
      const imm = num(a[2]);
      if (imm < -2048 || imm > 2047) throw new Error('Inmediato fuera de 12 bits: ' + imm);
      return (((imm & 0xFFF) << 20) | (reg(a[1]) << 15) | (I_T[op] << 12) | (reg(a[0]) << 7) | 0x13) >>> 0;
    }
    if (op in SH_T) {
      const [f7, f3] = SH_T[op], sh = num(a[2]);
      if (sh < 0 || sh > 31) throw new Error('Desplazamiento (shamt) inválido: ' + sh);
      return ((f7 << 25) | (sh << 20) | (reg(a[1]) << 15) | (f3 << 12) | (reg(a[0]) << 7) | 0x13) >>> 0;
    }
    if (op in LD_T) {
      const imm = num(a[1]);
      if (imm < -2048 || imm > 2047) throw new Error(`Offset ${op} fuera de 12 bits: ` + imm);
      return (((imm & 0xFFF) << 20) | (reg(a[2]) << 15) | (LD_T[op] << 12) | (reg(a[0]) << 7) | 0x03) >>> 0;
    }
    if (op in ST_T) {
      const imm = num(a[1]);
      if (imm < -2048 || imm > 2047) throw new Error(`Offset ${op} fuera de 12 bits: ` + imm);
      const o = imm & 0xFFF;
      return (((o >> 5) << 25) | (reg(a[0]) << 20) | (reg(a[2]) << 15) | (ST_T[op] << 12) | ((o & 31) << 7) | 0x23) >>> 0;
    }
    if (op in B_T) {
      const o = branchOff(a[2], pc);
      return ((((o >> 12) & 1) << 31) | (((o >> 5) & 0x3F) << 25) | (reg(a[1]) << 20) | (reg(a[0]) << 15) | (B_T[op] << 12) | (((o >> 1) & 0xF) << 8) | (((o >> 11) & 1) << 7) | 0x63) >>> 0;
    }
    if (op === 'lui' || op === 'auipc') {
      const raw = num(a[1]);
      // Acepta inmediato de 20 bits (0..0xFFFFF o -524288..524287)
      const u20 = raw < 0 ? (raw + 0x100000) : raw;
      if (u20 < 0 || u20 > 0xFFFFF) throw new Error('Inmediato lui fuera de 20 bits: ' + raw);
      return (((u20 & 0xFFFFF) << 12) | (reg(a[0]) << 7) | (op === 'lui' ? 0x37 : 0x17)) >>> 0;
    }
    if (op === 'jal') {
      const off = a[1] in labels ? labels[a[1]] - pc : num(a[1]);
      if (off < -1048576 || off > 1048574 || (off & 1)) throw new Error('Offset jal inválido: ' + a[1]);
      const j = off >> 1; // bits [20:1]
      const b20 = (j >> 19) & 1;
      const b10_1 = j & 0x3FF;
      const b11 = (j >> 10) & 1;
      const b19_12 = (j >> 11) & 0xFF;
      return ((b20 << 31) | (b19_12 << 12) | (b11 << 20) | (b10_1 << 21) | (reg(a[0]) << 7) | 0x6F) >>> 0;
    }
    if (op === 'jalr') {
      // Soporta 'jalr rd, rs1, imm' o 'jalr rd, imm(rs1)'
      let rs1, imm;
      if (a.length === 3 && !/^x\d+$/.test(a[2])) { rs1 = reg(a[1]); imm = num(a[2]); }   // jalr rd, rs1, imm
      else if (a.length === 3) { imm = num(a[1]); rs1 = reg(a[2]); }                       // jalr rd, imm(rs1)
      else { rs1 = reg(a[1]); imm = 0; }                                                   // jalr rd, rs1
      if (imm < -2048 || imm > 2047) throw new Error('Offset jalr fuera de 12 bits: ' + imm);
      return (((imm & 0xFFF) << 20) | (rs1 << 15) | (0 << 12) | (reg(a[0]) << 7) | 0x67) >>> 0;
    }
    throw new Error('Instrucción no soportada: ' + op);
  });
}

// ===== DESENSAMBLADOR RV32I (palabras de 32 bits -> texto) =====
function desensamblar(words) {
  const rName = {
    add: 'add', sub: 'sub', and: 'and', or: 'or', xor: 'xor',
    slt: 'slt', sltu: 'sltu', sll: 'sll', srl: 'srl', sra: 'sra'
  };
  const iName = { 0: 'addi', 2: 'slti', 3: 'sltiu', 4: 'xori', 6: 'ori', 7: 'andi' };
  const bName = { 0: 'beq', 1: 'bne', 4: 'blt', 5: 'bge', 6: 'bltu', 7: 'bgeu' };

  return words.map((raw, idx) => {
    const w = raw >>> 0, pc = idx * 4;
    const op = w & 0x7f;
    const rd = (w >> 7) & 31;
    const f3 = (w >> 12) & 7;
    const rs1 = (w >> 15) & 31;
    const rs2 = (w >> 20) & 31;
    const f7 = w >>> 25;
    const immI = (w >> 20); // ya extendido a 32 bits con signo en JS

    let asm = `.word 0x${w.toString(16).padStart(8, '0')}`;
    if (op === 0x33) {
      const key = Object.keys(R_T).find(k => R_T[k][0] === f7 && R_T[k][1] === f3);
      if (key && rName[key]) asm = `${rName[key]} x${rd}, x${rs1}, x${rs2}`;
    } else if (op === 0x13) {
      if (f3 === 1 && f7 === 0x00) asm = `slli x${rd}, x${rs1}, ${rs2}`;
      else if (f3 === 5 && f7 === 0x00) asm = `srli x${rd}, x${rs1}, ${rs2}`;
      else if (f3 === 5 && f7 === 0x20) asm = `srai x${rd}, x${rs1}, ${rs2}`;
      else if (iName[f3]) asm = `${iName[f3]} x${rd}, x${rs1}, ${immI}`;
    } else if (op === 0x03 && Object.values(LD_T).includes(f3)) {
      asm = `${Object.keys(LD_T).find(k => LD_T[k] === f3)} x${rd}, ${immI}(x${rs1})`;
    } else if (op === 0x23 && Object.values(ST_T).includes(f3)) {
      const immS = (((w >> 25) << 5) | ((w >> 7) & 31)) << 20 >> 20;
      asm = `${Object.keys(ST_T).find(k => ST_T[k] === f3)} x${rs2}, ${immS}(x${rs1})`;
    } else if (op === 0x63 && bName[f3]) {
      const rawOff = (((w >> 31) & 1) << 12) | (((w >> 7) & 1) << 11) | (((w >> 25) & 0x3F) << 5) | (((w >> 8) & 0xF) << 1);
      const off = (rawOff << 19) >> 19;
      asm = `${bName[f3]} x${rs1}, x${rs2}, ${off}`;
    } else if (op === 0x37 || op === 0x17) {
      const u20 = w >>> 12;
      asm = `${op === 0x37 ? 'lui' : 'auipc'} x${rd}, ${u20}`;
    } else if (op === 0x6F) {
      const b20 = (w >>> 31) & 1;
      const b19_12 = (w >> 12) & 0xFF;
      const b11 = (w >> 20) & 1;
      const b10_1 = (w >> 21) & 0x3FF;
      const rawOff = (b20 << 20) | (b19_12 << 12) | (b11 << 11) | (b10_1 << 1);
      const off = (rawOff << 11) >> 11;
      asm = `jal x${rd}, ${off}`;
    } else if (op === 0x67 && f3 === 0) {
      asm = `jalr x${rd}, ${immI}(x${rs1})`;
    }
    return `0x${pc.toString(16).padStart(4, '0')}: ${asm}`;
  }).join('\n');
}

