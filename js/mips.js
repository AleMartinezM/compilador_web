// ===== MIPS32 =====
// Tres piezas: (1) traductor RISC-V -> MIPS (texto a texto), (2) ensamblador MIPS32
// (texto -> palabras de 32 bits) y (3) ejecutor MIPS32 para comprobar el resultado.
//
// Modelo de máquina (igual que el RISC-V de las diapositivas): memoria de programa y memoria
// de datos separadas; el programa empieza en la dirección 0 y los datos también (2048 bytes).

const MIPS_NOMBRES = ['zero', 'at', 'v0', 'v1', 'a0', 'a1', 'a2', 'a3', 't0', 't1', 't2', 't3', 't4', 't5', 't6', 't7',
  's0', 's1', 's2', 's3', 's4', 's5', 's6', 's7', 't8', 't9', 'k0', 'k1', 'gp', 'sp', 'fp', 'ra'];
const MIPS_NUM = Object.fromEntries(MIPS_NOMBRES.map((n, i) => [n, i])); MIPS_NUM.s8 = 30;

// ---- Mapa de registros RISC-V -> MIPS ----
// El compilador solo usa x0, x5..x27 (variables) y x28..x31 (temporales).
// $at ($1) queda libre: el traductor lo usa como temporal (igual que un ensamblador MIPS real).
const MIPS_VARS = [16, 17, 18, 19, 20, 21, 22, 23,   // $s0-$s7
  8, 9, 10, 11, 12, 13, 14, 15,                       // $t0-$t7
  4, 5, 6, 7,                                         // $a0-$a3
  2, 3,                                               // $v0-$v1
  26];                                                // $k0   -> 23 variables (x5..x27)
const MIPS_TEMPS = [24, 25, 27, 28];                  // $t8, $t9, $k1, $gp -> x28..x31
const MAPA_RV_MIPS = (() => {
  const m = new Array(32).fill(undefined); m[0] = 0;
  MIPS_VARS.forEach((r, i) => m[5 + i] = r);
  MIPS_TEMPS.forEach((r, i) => m[28 + i] = r);
  m[1] = 31;   // x1 (ra)  -> $ra
  m[2] = 29;   // x2 (sp)  -> $sp
  m[3] = 30;   // x3       -> $fp (temporal de las traducciones de vuelta; el compilador no usa x3)
  return m;
})();
const nombreMIPS = n => '$' + MIPS_NOMBRES[n];

// ===== 1) TRADUCTOR RISC-V -> MIPS (texto -> texto) =====
// opciones.delaySlot: MIPS real ejecuta la instrucción siguiente a un salto (slot de retardo).
// Si es true se escribe un nop después de cada salto.
function riscvAMIPS(asmRV, { delaySlot = true } = {}) {
  const out = [], emit = s => out.push('    ' + s), nop = () => { if (delaySlot) emit('nop'); };
  const rg = x => {
    const m = /^x(\d+)$/.exec(x), n = m ? +m[1] : -1;
    if (!(n >= 0 && n < 32)) throw new Error('Registro RISC-V inválido: ' + x);
    if (MAPA_RV_MIPS[n] === undefined) throw new Error(`El registro ${x} no tiene equivalente en el mapa MIPS (el compilador solo usa x0 y x5..x31)`);
    return nombreMIPS(MAPA_RV_MIPS[n]);
  };
  const R = { add: 'addu', sub: 'subu', and: 'and', or: 'or', xor: 'xor', slt: 'slt', sltu: 'sltu', sll: 'sllv', srl: 'srlv', sra: 'srav' };
  const I = { addi: 'addiu', slti: 'slti', sltiu: 'sltiu', sltui: 'sltiu' };
  const L = { andi: 'and', ori: 'or', xori: 'xor' };            // lógicas con inmediato
  const S = { slli: 'sll', srli: 'srl', srai: 'sra' };
  const imm12 = v => { if (!Number.isInteger(v) || v < -2048 || v > 2047) throw new Error('Inmediato RISC-V fuera de rango: ' + v); return v; };

  asmRV.split('\n').map(l => l.split('#')[0].trim()).filter(Boolean).forEach(l => {
    if (l.endsWith(':')) { out.push(l); return; }
    const [op, ...a] = l.split(/[\s,()]+/).filter(Boolean);
    if (op in R) emit(`${R[op]} ${rg(a[0])}, ${rg(a[1])}, ${rg(a[2])}`);
    else if (op in I) emit(`${I[op]} ${rg(a[0])}, ${rg(a[1])}, ${imm12(+a[2])}`);
    else if (op in L) {
      const v = imm12(+a[2]);
      // En MIPS andi/ori/xori rellenan con CEROS; en RISC-V extienden el signo.
      // Con inmediato negativo se carga la constante en $at y se usa la forma de 3 registros.
      if (v >= 0) emit(`${op} ${rg(a[0])}, ${rg(a[1])}, ${v}`);
      else { emit(`addiu $at, $zero, ${v}`); emit(`${L[op]} ${rg(a[0])}, ${rg(a[1])}, $at`); }
    }
    else if (op in S) emit(`${S[op]} ${rg(a[0])}, ${rg(a[1])}, ${+a[2] & 31}`);
    else if (['lw', 'sw', 'lb', 'lbu', 'lh', 'lhu', 'sb', 'sh'].includes(op)) emit(`${op} ${rg(a[0])}, ${imm12(+a[1])}(${rg(a[2])})`);
    else if (op === 'lui') { emit(`li ${rg(a[0])}, ${((+a[1] & 0xFFFFF) << 12) | 0}`); }   // lui rd, imm20 -> rd = imm20 << 12
    else if (op === 'jal') {                              // jal x1, L -> jal L ($ra) · jal x0, L -> j L
      if (a[0] === 'x1') { emit(`jal ${a[1]}`); nop(); }
      else if (a[0] === 'x0') { emit(`j ${a[1]}`); nop(); }
      else throw new Error('Traductor MIPS: jal solo se traduce con rd = x0 o x1 (ra)');
    }
    else if (op === 'jalr') {                             // jalr x0, 0(rs1) -> jr rs1
      if (a[0] === 'x0' && +a[1] === 0) { emit(`jr ${rg(a[2])}`); nop(); }
      else throw new Error('Traductor MIPS: jalr solo se traduce como retorno (jalr x0, 0(rs1))');
    }
    else if (op === 'beq' && a[0] === 'x0' && a[1] === 'x0') { emit(`j ${a[2]}`); nop(); }   // salto incondicional
    else if (op === 'beq' || op === 'bne') { emit(`${op} ${rg(a[0])}, ${rg(a[1])}, ${a[2]}`); nop(); }
    else if (op === 'blt' || op === 'bge' || op === 'bltu' || op === 'bgeu') {   // MIPS no tiene blt/bge reales: slt/sltu + bne/beq
      emit(`${op.endsWith('u') ? 'sltu' : 'slt'} $at, ${rg(a[0])}, ${rg(a[1])}`);
      emit(`${op.startsWith('blt') ? 'bne' : 'beq'} $at, $zero, ${a[2]}`); nop();
    }
    else if (op === 'auipc') throw new Error('Traductor MIPS: auipc suma el PC de RISC-V y no tiene equivalente en MIPS (el PC cambia al traducir)');
    else throw new Error('Traductor MIPS: instrucción RISC-V no soportada: ' + op);
  });
  return out.join('\n');
}

// ===== 2) ENSAMBLADOR MIPS32 (texto -> palabras de 32 bits) =====
// Cargas/almacenamientos MIPS32: lb lh lw lbu lhu sb sh sw
const MLS_T = { lb: 0x20, lh: 0x21, lw: 0x23, lbu: 0x24, lhu: 0x25, sb: 0x28, sh: 0x29, sw: 0x2B };
const MR_T = { add: 0x20, addu: 0x21, sub: 0x22, subu: 0x23, and: 0x24, or: 0x25, xor: 0x26, nor: 0x27, slt: 0x2a, sltu: 0x2b };
const MRV_T = { sllv: 0x04, srlv: 0x06, srav: 0x07 };            // rd, rt, rs
const MSH_T = { sll: 0x00, srl: 0x02, sra: 0x03 };               // rd, rt, shamt
const MI_T = { addi: [8, 1], addiu: [9, 1], slti: [0xa, 1], sltiu: [0xb, 1], andi: [0xc, 0], ori: [0xd, 0], xori: [0xe, 0] }; // [opcode, ¿con signo?]

function regMIPS(x) {
  if (x === undefined) throw new Error('Falta un operando (registro)');
  const s = String(x).trim();
  if (s[0] === '$') {
    const n = s.slice(1);
    if (/^\d+$/.test(n) && +n < 32) return +n;
    if (n in MIPS_NUM) return MIPS_NUM[n];
  }
  throw new Error('Registro MIPS inválido: ' + x);
}
function numMIPS(x, lo, hi, que = 'Inmediato') {
  const v = (x === undefined || String(x).trim() === '') ? NaN : Number(x);
  if (!Number.isInteger(v)) throw new Error(`${que} no válido: ${x}`);
  if (v < lo || v > hi) throw new Error(`${que} fuera de rango [${lo}, ${hi}]: ${v}`);
  return v;
}

// Pseudo-instrucciones soportadas: nop, move, b, li, blt, bge, bgt, ble (se expanden a instrucciones reales)
function expandirMIPS(op, a) {
  const at = '$at', z = '$zero';
  if (op === 'nop') return [['sll', z, z, '0']];
  if (op === 'move') return [['addu', a[0], z, a[1]]];
  if (op === 'b') return [['beq', z, z, a[0]]];
  if (op === 'li') {
    const v = numMIPS(a[1], -2147483648, 4294967295), u = v >>> 0;
    if (v >= -32768 && v <= 32767) return [['addiu', a[0], z, String(v)]];
    if (u <= 0xFFFF) return [['ori', a[0], z, String(u)]];
    const r = [['lui', a[0], String(u >>> 16)]];
    if (u & 0xFFFF) r.push(['ori', a[0], a[0], String(u & 0xFFFF)]);
    return r;
  }
  if (op === 'blt') return [['slt', at, a[0], a[1]], ['bne', at, z, a[2]]];
  if (op === 'bge') return [['slt', at, a[0], a[1]], ['beq', at, z, a[2]]];
  if (op === 'bgt') return [['slt', at, a[1], a[0]], ['bne', at, z, a[2]]];
  if (op === 'ble') return [['slt', at, a[1], a[0]], ['beq', at, z, a[2]]];
  return [[op, ...a]];
}

function ensamblarMIPS(asm) {
  // Pasada 1: etiquetas e instrucciones (ya expandidas)
  const labels = {}, insts = [];
  asm.split('\n').forEach((raw, n) => {
    let l = raw.split('#')[0].trim(), m;
    while ((m = /^([A-Za-z_.$][\w.$]*):\s*(.*)$/.exec(l))) {
      if (m[1] in labels) throw new Error(`Línea ${n + 1}: etiqueta repetida '${m[1]}'`);
      labels[m[1]] = insts.length; l = m[2];
    }
    if (!l || l[0] === '.') return;                       // vacío o directiva (.text, .globl...)
    const [op, ...a] = l.split(/[\s,()]+/).filter(Boolean);
    try { expandirMIPS(op, a).forEach(i => insts.push({ op: i[0], a: i.slice(1), n: n + 1 })); }
    catch (e) { throw new Error(`Línea ${n + 1}: ${e.message}`); }
  });

  // Pasada 2: codificación
  const objetivo = (et, i, que) => {
    if (et === undefined) throw new Error(`Falta la etiqueta en '${que}'`);
    if (!(et in labels)) {
      if (/^(0x[0-9a-f]+|\d+)$/i.test(et)) return Number(et);       // índice absoluto de palabra (formato del desensamblador)
      throw new Error(`Etiqueta no encontrada: ${et}`);
    }
    return labels[et];
  };
  return insts.map((ins, i) => {
    const { op, a } = ins;
    try {
      const Rw = (rs, rt, rd, sh, fn) => ((rs << 21) | (rt << 16) | (rd << 11) | (sh << 6) | fn) >>> 0;
      if (op in MR_T) return Rw(regMIPS(a[1]), regMIPS(a[2]), regMIPS(a[0]), 0, MR_T[op]);
      if (op in MRV_T) return Rw(regMIPS(a[2]), regMIPS(a[1]), regMIPS(a[0]), 0, MRV_T[op]);
      if (op in MSH_T) return Rw(0, regMIPS(a[1]), regMIPS(a[0]), numMIPS(a[2], 0, 31, 'Desplazamiento'), MSH_T[op]);
      if (op === 'jr') return Rw(regMIPS(a[0]), 0, 0, 0, 0x08);
      if (op in MI_T) {
        const [oc, sg] = MI_T[op], v = sg ? numMIPS(a[2], -32768, 32767) : numMIPS(a[2], 0, 65535);
        return ((oc << 26) | (regMIPS(a[1]) << 21) | (regMIPS(a[0]) << 16) | (v & 0xFFFF)) >>> 0;
      }
      if (op === 'lui') return ((0xF << 26) | (regMIPS(a[0]) << 16) | (numMIPS(a[1], 0, 65535) & 0xFFFF)) >>> 0;
      if (op in MLS_T) {
        const off = a.length === 2 ? 0 : numMIPS(a[1], -32768, 32767, 'Desplazamiento'), base = a[a.length - 1];
        return ((MLS_T[op] << 26) | (regMIPS(base) << 21) | (regMIPS(a[0]) << 16) | (off & 0xFFFF)) >>> 0;
      }
      if (op === 'beq' || op === 'bne') {
        const numerico = a[2] !== undefined && !(a[2] in labels) && /^-?(0x[0-9a-f]+|\d+)$/i.test(a[2]);
        const off = numerico ? Number(a[2]) : objetivo(a[2], i, op) - (i + 1);   // en palabras, relativo a PC+4 (número = formato del desensamblador)
        if (off < -32768 || off > 32767) throw new Error('Salto demasiado lejano');
        return (((op === 'beq' ? 4 : 5) << 26) | (regMIPS(a[0]) << 21) | (regMIPS(a[1]) << 16) | (off & 0xFFFF)) >>> 0;
      }
      if (op === 'j' || op === 'jal') return (((op === 'j' ? 2 : 3) << 26) | (objetivo(a[0], i, op) & 0x3FFFFFF)) >>> 0;
      throw new Error('Instrucción no soportada: ' + op);
    } catch (e) { throw new Error(`Línea ${ins.n}: ${e.message}`); }
  });
}



// ===== 4) DESENSAMBLADOR MIPS32 (palabras de 32 bits -> texto) =====
function desensamblarMIPS(words) {
  const rByFn = {
    0x20: 'add', 0x21: 'addu', 0x22: 'sub', 0x23: 'subu',
    0x24: 'and', 0x25: 'or', 0x26: 'xor', 0x27: 'nor',
    0x2a: 'slt', 0x2b: 'sltu'
  };
  const rShiftImm = { 0x00: 'sll', 0x02: 'srl', 0x03: 'sra' };
  const rShiftVar = { 0x04: 'sllv', 0x06: 'srlv', 0x07: 'srav' };
  const iSigned = { 0x08: 'addi', 0x09: 'addiu', 0x0a: 'slti', 0x0b: 'sltiu' };
  const iUnsigned = { 0x0c: 'andi', 0x0d: 'ori', 0x0e: 'xori' };

  return words.map((raw, idx) => {
    const w = raw >>> 0;
    const pc = idx * 4;
    const op = w >>> 26;
    const rs = (w >>> 21) & 31;
    const rt = (w >>> 16) & 31;
    const rd = (w >>> 11) & 31;
    const sh = (w >>> 6) & 31;
    const fn = w & 63;
    const imm = (w << 16) >> 16;
    const uimm = w & 0xFFFF;

    let asm = `.word 0x${w.toString(16).padStart(8, '0')}`;

    if (op === 0) {
      if (w === 0) asm = 'nop';
      else if (fn === 0x08) asm = `jr ${nombreMIPS(rs)}`;
      else if (rShiftImm[fn]) asm = `${rShiftImm[fn]} ${nombreMIPS(rd)}, ${nombreMIPS(rt)}, ${sh}`;
      else if (rShiftVar[fn]) asm = `${rShiftVar[fn]} ${nombreMIPS(rd)}, ${nombreMIPS(rt)}, ${nombreMIPS(rs)}`;
      else if (rByFn[fn]) asm = `${rByFn[fn]} ${nombreMIPS(rd)}, ${nombreMIPS(rs)}, ${nombreMIPS(rt)}`;
    } else if (op === 2 || op === 3) {
      const target = w & 0x3FFFFFF;
      asm = `${op === 2 ? 'j' : 'jal'} 0x${target.toString(16)}`;
    } else if (op === 4 || op === 5) {
      asm = `${op === 4 ? 'beq' : 'bne'} ${nombreMIPS(rs)}, ${nombreMIPS(rt)}, ${imm}`;
    } else if (op === 0x0f) {
      asm = `lui ${nombreMIPS(rt)}, ${uimm}`;
    } else if (Object.values(MLS_T).includes(op)) {
      asm = `${Object.keys(MLS_T).find(k => MLS_T[k] === op)} ${nombreMIPS(rt)}, ${imm}(${nombreMIPS(rs)})`;
    } else if (iSigned[op]) {
      asm = `${iSigned[op]} ${nombreMIPS(rt)}, ${nombreMIPS(rs)}, ${imm}`;
    } else if (iUnsigned[op]) {
      asm = `${iUnsigned[op]} ${nombreMIPS(rt)}, ${nombreMIPS(rs)}, ${uimm}`;
    }

    return `0x${pc.toString(16).padStart(4, '0')}: ${asm}`;
  }).join('\n');
}