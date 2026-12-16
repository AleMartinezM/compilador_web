// ===== TRADUCTOR BIDIRECCIONAL ENTRE ARQUITECTURAS DE 32 BITS =====
// Soporta traducción entre: 'riscv' (RV32I), 'mips' (MIPS32) y 'arm' (ARM32).
// Admite ensamblador o palabras de 32 bits (hexadecimal 0x... o binario de 32 bits).

const TR_MIPS_REGS = {
  $zero: 0, $0: 0, $at: 1, $1: 1,
  $v0: 2, $2: 2, $v1: 3, $3: 3,
  $a0: 4, $4: 4, $a1: 5, $5: 5, $a2: 6, $6: 6, $a3: 7, $7: 7,
  $t0: 8, $8: 8, $t1: 9, $9: 9, $t2: 10, $10: 10, $t3: 11, $11: 11,
  $t4: 12, $12: 12, $t5: 13, $13: 13, $t6: 14, $14: 14, $t7: 15, $15: 15,
  $s0: 16, $16: 16, $s1: 17, $17: 17, $s2: 18, $18: 18, $s3: 19, $19: 19,
  $s4: 20, $20: 20, $s5: 21, $21: 21, $s6: 22, $22: 22, $s7: 23, $23: 23,
  $t8: 24, $24: 24, $t9: 25, $25: 25,
  $k0: 26, $26: 26, $k1: 27, $27: 27,
  $gp: 28, $28: 28, $sp: 29, $29: 29, $fp: 30, $30: 30, $ra: 31, $31: 31
};

function parsearRegMIPS(x) {
  const s = String(x || '').trim().toLowerCase();
  if (s in TR_MIPS_REGS) return TR_MIPS_REGS[s];
  throw new Error('Registro MIPS inválido: ' + x);
}

function parsearInt(x, que = 'Inmediato') {
  const s = String(x || '').trim().replace(/^#/, '');
  if (!s) throw new Error(`${que} vacío`);
  const n = /^0x[0-9a-f]+$/i.test(s) ? parseInt(s, 16) : Number(s);
  if (!Number.isInteger(n)) throw new Error(`${que} no válido: ${x}`);
  return n;
}

function extraerPalabras32Bits(texto) {
  const tokens = String(texto || '')
    .split(/[\s,;]+/)
    .map(t => t.trim())
    .filter(Boolean);

  if (!tokens.length) return null;

  const words = [];
  for (const tk of tokens) {
    if (/^0x[0-9a-f]{1,8}$/i.test(tk) || /^[0-9a-f]{8}$/i.test(tk)) {   // 0x... o 8 dígitos hex (formato de la pestaña Hex)
      words.push(parseInt(tk.replace(/^0x/i, ''), 16) >>> 0);
    } else if (/^[01]{32}$/.test(tk)) {
      words.push(parseInt(tk, 2) >>> 0);
    } else {
      return null;
    }
  }
  return words;
}

// Quita el prefijo de dirección "0x0000: " que producen los desensambladores
function limpiarDesensamblado(dasmTexto) {
  return String(dasmTexto || '')
    .split('\n')
    .map(l => l.replace(/^\s*0x[0-9a-f]+\s*:\s*/i, '').trim())
    .filter(Boolean)
    .join('\n');
}

// Un desensamblador escribe los destinos de salto como números (relativos o absolutos según la ISA).
// Aquí se reconstruyen etiquetas a partir de las direcciones para poder traducir el programa:
//   RISC-V: desplazamiento en bytes desde el salto · MIPS beq/bne: instrucciones desde pc+4 · MIPS j/jal: índice absoluto de palabra
//   ARM: dirección absoluta en bytes
function etiquetarSaltos(arq, dasmTexto) {
  const items = String(dasmTexto || '').split('\n').map(l => l.trim()).filter(Boolean).map(l => {
    const m = /^0x([0-9a-f]+)\s*:\s*(.*)$/i.exec(l);
    return m ? { addr: parseInt(m[1], 16), txt: m[2] } : { addr: null, txt: l };
  });
  const destinos = new Set();
  const nombre = d => 'Lb' + d;
  for (const it of items) {
    if (it.addr === null) continue;
    let m, d = null, re = null;
    if (arq === 'riscv') {
      if ((m = /^((?:beq|bne|blt|bge|bltu|bgeu)\s+\S+,\s*\S+,\s*)(-?\d+)$/.exec(it.txt))) { d = it.addr + Number(m[2]); re = m[1]; }
      else if ((m = /^(jal\s+\S+,\s*)(-?\d+)$/.exec(it.txt))) { d = it.addr + Number(m[2]); re = m[1]; }
    } else if (arq === 'mips') {
      if ((m = /^((?:beq|bne)\s+\S+,\s*\S+,\s*)(-?\d+)$/.exec(it.txt))) { d = it.addr + 4 + 4 * Number(m[2]); re = m[1]; }
      else if ((m = /^((?:j|jal)\s+)(0x[0-9a-f]+|\d+)$/i.exec(it.txt))) { d = Number(m[2]) * 4; re = m[1]; }
    } else if (arq === 'arm') {
      if ((m = /^(bl?[a-z]{0,2}\s+)(0x[0-9a-f]+)$/i.exec(it.txt))) { d = Number(m[2]); re = m[1]; }
    }
    if (re !== null) { destinos.add(d); it.txt = re + nombre(d); }
  }
  const out = []; let fin = 0;
  for (const it of items) {
    if (it.addr !== null) { fin = it.addr + 4; if (destinos.has(it.addr)) out.push(nombre(it.addr) + ':'); }
    out.push(it.txt);
  }
  if (destinos.has(fin)) out.push(nombre(fin) + ':');
  return out.join('\n');
}

// Normaliza cualquier entrada (asm o palabras de 32 bits) a ensamblador RISC-V canónico
function normalizarARV(origen, codigo) {
  const arq = String(origen || '').toLowerCase();
  const words = extraerPalabras32Bits(codigo);

  if (arq === 'riscv') {
    if (words && typeof desensamblar === 'function') {
      return etiquetarSaltos('riscv', desensamblar(words));
    }
    return String(codigo || '').trim();
  }

  if (arq === 'mips') {
    let asmM = String(codigo || '').trim();
    if (words) {
      if (typeof desensamblarMIPS !== 'function') {
        throw new Error('No está disponible desensamblarMIPS.');
      }
      asmM = etiquetarSaltos('mips', desensamblarMIPS(words));
    }
    return mipsARV(asmM);
  }

  if (arq === 'arm') {
    let asmA = String(codigo || '').trim();
    if (words) {
      if (typeof desensamblarARM !== 'function') {
        throw new Error('No está disponible desensamblarARM.');
      }
      asmA = etiquetarSaltos('arm', desensamblarARM(words));
    }
    return armARV(asmA);
  }

  throw new Error('Arquitectura de origen no soportada: ' + origen);
}

// Carga una constante de 32 bits en rd (addi si cabe en 12 bits; si no, lui + addi)
function cargarInmRVGlobal(emit, rd, imm) {
  imm = imm | 0;
  if (imm >= -2048 && imm <= 2047) { emit(`addi ${rd}, x0, ${imm}`); return; }
  const lo = (imm << 20) >> 20, hi = ((imm - lo) >>> 12) & 0xFFFFF;
  emit(`lui ${rd}, ${hi}`);
  if (lo) emit(`addi ${rd}, ${rd}, ${lo}`);
}

// Convierte ensamblador MIPS32 -> ensamblador RISC-V (RV32I)
function mipsARV(asmMIPS) {
  const lines = String(asmMIPS || '')
    .split('\n')
    .map(l => l.split(/[#;]|\/\//)[0].trim())
    .filter(Boolean);

  const out = [];
  const emit = s => out.push('    ' + s);

  const rvReg = mReg => {
    const idx = parsearRegMIPS(mReg);
    if (idx === 0) return 'x0';
    if (typeof MAPA_RV_MIPS !== 'undefined') {
      for (let n = 0; n < 32; n++) {
        if (MAPA_RV_MIPS[n] === idx) return 'x' + n;
      }
    }
    if (idx === 1) return 'x3';                       // $at: temporal del traductor
    if (idx === 30) throw new Error("Traductor MIPS → RISC-V: $fp está reservado por el traductor; usa otro registro");
    throw new Error('Traductor MIPS → RISC-V: registro sin equivalente: $' + idx);
  };

  let pendienteCmp = null;

  for (const l of lines) {
    if (l.endsWith(':')) {
      out.push(l);
      continue;
    }
    const parts = l.split(/[\s,()]+/).filter(Boolean);
    const op = (parts[0] || '').toLowerCase();
    const a = parts.slice(1);
    if (!op || op === 'nop') continue;

    if (op === 'addu' || op === 'add') {
      emit(`add ${rvReg(a[0])}, ${rvReg(a[1])}, ${rvReg(a[2])}`);
    } else if (op === 'subu' || op === 'sub') {
      emit(`sub ${rvReg(a[0])}, ${rvReg(a[1])}, ${rvReg(a[2])}`);
    } else if (op === 'and') {
      emit(`and ${rvReg(a[0])}, ${rvReg(a[1])}, ${rvReg(a[2])}`);
    } else if (op === 'or') {
      emit(`or ${rvReg(a[0])}, ${rvReg(a[1])}, ${rvReg(a[2])}`);
    } else if (op === 'xor') {
      emit(`xor ${rvReg(a[0])}, ${rvReg(a[1])}, ${rvReg(a[2])}`);
    } else if (op === 'slt') {
      const rd = rvReg(a[0]), r1 = rvReg(a[1]), r2 = rvReg(a[2]);
      emit(`slt ${rd}, ${r1}, ${r2}`);
      pendienteCmp = { tipo: 'slt', rd, a: r1, b: r2, pos: out.length - 1 };
    } else if (op === 'sltu') {
      const rd = rvReg(a[0]), r1 = rvReg(a[1]), r2 = rvReg(a[2]);
      emit(`sltu ${rd}, ${r1}, ${r2}`);
      pendienteCmp = { tipo: 'sltu', rd, a: r1, b: r2, pos: out.length - 1 };
    } else if (op === 'addiu' || op === 'addi') {
      const rd = rvReg(a[0]), r1 = rvReg(a[1]), imm = parsearInt(a[2], 'Inmediato');
      if (r1 === 'x0' && imm === 0 && rd === 'x0') {
        emit('beq x0, x0, fin');
      } else if (imm < -2048 || imm > 2047) {   // MIPS admite 16 bits con signo; RV32I solo 12
        if (r1 === 'x0') cargarInmRVGlobal(emit, rd, imm);
        else { cargarInmRVGlobal(emit, 'x3', imm); emit(`add ${rd}, ${r1}, x3`); }
      } else {
        emit(`addi ${rd}, ${r1}, ${imm}`);
      }
    } else if (op === 'andi' || op === 'ori' || op === 'xori') {   // MIPS: inmediato de 16 bits sin signo; RV32I solo admite 12 con signo
      const im = parsearInt(a[2], 'Inmediato');
      if (im > 2047) { cargarInmRVGlobal(emit, 'x3', im); emit(`${op.slice(0, -1)} ${rvReg(a[0])}, ${rvReg(a[1])}, x3`); }
      else emit(`${op} ${rvReg(a[0])}, ${rvReg(a[1])}, ${im}`);
    } else if (op === 'slti') {
      const rd = rvReg(a[0]), r1 = rvReg(a[1]), imm = parsearInt(a[2], 'Inmediato');
      emit(`slti ${rd}, ${r1}, ${imm}`);
      pendienteCmp = { tipo: 'slt', rd, a: r1, b: imm, pos: out.length - 1 };
    } else if (op === 'sltiu') {
      const rd = rvReg(a[0]), r1 = rvReg(a[1]), imm = parsearInt(a[2], 'Inmediato');
      emit(`sltiu ${rd}, ${r1}, ${imm}`);
      pendienteCmp = { tipo: 'sltu', rd, a: r1, b: imm, pos: out.length - 1 };
    } else if (op === 'sllv' || op === 'srlv' || op === 'srav') {   // sllv rd, rt, rs  (rt desplazado por rs)
      emit(`${{ sllv: 'sll', srlv: 'srl', srav: 'sra' }[op]} ${rvReg(a[0])}, ${rvReg(a[1])}, ${rvReg(a[2])}`);
    } else if (op === 'nor') {
      emit(`or ${rvReg(a[0])}, ${rvReg(a[1])}, ${rvReg(a[2])}`); emit(`xori ${rvReg(a[0])}, ${rvReg(a[0])}, -1`);
    } else if (op === 'move') {
      emit(`addi ${rvReg(a[0])}, ${rvReg(a[1])}, 0`);
    } else if (op === 'b') {
      emit(`beq x0, x0, ${a[0]}`);
    } else if (op === 'blt' || op === 'bge' || op === 'bgt' || op === 'ble') {
      const r1 = rvReg(a[0]), r2 = rvReg(a[1]);
      emit(op === 'blt' ? `blt ${r1}, ${r2}, ${a[2]}` : op === 'bge' ? `bge ${r1}, ${r2}, ${a[2]}` : op === 'bgt' ? `blt ${r2}, ${r1}, ${a[2]}` : `bge ${r2}, ${r1}, ${a[2]}`);
    } else if (op === 'sll') {
      const rd = rvReg(a[0]), rt = rvReg(a[1]), sh = parsearInt(a[2], 'Shift') & 31;
      emit(`slli ${rd}, ${rt}, ${sh}`);
    } else if (op === 'srl') {
      const rd = rvReg(a[0]), rt = rvReg(a[1]), sh = parsearInt(a[2], 'Shift') & 31;
      emit(`srli ${rd}, ${rt}, ${sh}`);
    } else if (op === 'sra') {
      const rd = rvReg(a[0]), rt = rvReg(a[1]), sh = parsearInt(a[2], 'Shift') & 31;
      emit(`srai ${rd}, ${rt}, ${sh}`);
    } else if (['lw', 'sw', 'lb', 'lbu', 'lh', 'lhu', 'sb', 'sh'].includes(op)) {
      emit(`${op} ${rvReg(a[0])}, ${parsearInt(a[1], 'Offset')}(${rvReg(a[2])})`);
    } else if (op === 'lui') {        // MIPS: rd = imm16 << 16
      cargarInmRVGlobal(emit, rvReg(a[0]), (parsearInt(a[1], 'Inmediato lui') & 0xFFFF) << 16);
    } else if (op === 'li') {
      cargarInmRVGlobal(emit, rvReg(a[0]), parsearInt(a[1], 'Inmediato'));
    } else if (op === 'jal') {
      emit(`jal x1, ${a[0]}`);
    } else if (op === 'jr') {
      emit(`jalr x0, 0(${rvReg(a[0])})`);
    } else if (op === 'beq' || op === 'bne') {
      const r1 = rvReg(a[0]), r2 = rvReg(a[1]), etq = a[2];
      // Solo se fusiona el par que genera el traductor RISC-V → MIPS: slt $at,a,b inmediatamente antes de bne/beq $at,$zero
      if (pendienteCmp && pendienteCmp.pos === out.length - 1 && pendienteCmp.rd === 'x3' && r1 === 'x3' && r2 === 'x0') {
        out.pop(); // reemplaza el slt previo por el salto directo RV32I
        const esImm = typeof pendienteCmp.b === 'number';
        const opRV = pendienteCmp.tipo === 'sltu'
          ? (op === 'bne' ? 'bltu' : 'bgeu')
          : (op === 'bne' ? 'blt' : 'bge');
        if (esImm) {
          emit(`addi x3, x0, ${pendienteCmp.b}`);
          emit(`${opRV} ${pendienteCmp.a}, x3, ${etq}`);
        } else {
          emit(`${opRV} ${pendienteCmp.a}, ${pendienteCmp.b}, ${etq}`);
        }
        pendienteCmp = null;
      } else {
        emit(`${op} ${r1}, ${r2}, ${etq}`);
      }
      pendienteCmp = null;
    } else if (op === 'j') {
      emit(`beq x0, x0, ${a[0]}`);
    } else {
      throw new Error('Traductor MIPS → RISC-V: instrucción no soportada: ' + op);
    }
  }

  return out.join('\n');
}

// Convierte ensamblador ARM32 -> ensamblador RISC-V (RV32I)
function armARV(asmARM) {
  // No cortar en '#' porque en ARM32 '#' marca inmediatos (#10, #0)
  const lines = String(asmARM || '')
    .split('\n')
    .map(l => l.split(/[@;]|\/\//)[0].trim())
    .filter(Boolean);

  const out = [];
  const emit = s => out.push('    ' + s);

  const rvReg = aReg => {
    const idx = parseRegARM(aReg);
    if (idx === 0) return 'x0';
    if (typeof MAPA_RV_ARM !== 'undefined') {
      for (let n = 1; n <= 31; n++) {
        if (MAPA_RV_ARM[n] === idx) return 'x' + n;
      }
    }
    throw new Error('Traductor ARM → RISC-V: registro sin equivalente: ' + aReg);
  };

  let ultimoCmp = null;

  // Carga una constante de 32 bits en rd: addi si cabe en 12 bits; si no, lui + addi
  function cargarInmRV(rd, imm) {
    imm = imm | 0;
    if (imm >= -2048 && imm <= 2047) { emit(`addi ${rd}, x0, ${imm}`); return; }
    const lo = (imm << 20) >> 20, hi = ((imm - lo) >>> 12) & 0xFFFFF;
    emit(`lui ${rd}, ${hi}`);
    if (lo) emit(`addi ${rd}, ${rd}, ${lo}`);
  }

  function separarCond(mnem) {
    for (const code of Object.keys(COND_ARM).sort((a, b) => b.length - a.length)) {
      if (mnem.endsWith(code) && mnem.length > code.length) {
        const base = mnem.slice(0, -code.length);
        if (base in DP_OP || base === 'b' || base === 'bl' || base === 'bx' || base in ARM_MEM_STD || base in ARM_MEM_EXT) {
          return { base, cond: code };
        }
      }
    }
    return { base: mnem, cond: 'al' };
  }

  for (const l of lines) {
    if (l.endsWith(':')) {
      out.push(l);
      continue;
    }
    const tokens = l.replace(/[\[\],#]+/g, ' ').trim().split(/\s+/).filter(Boolean);
    const mnem = (tokens[0] || '').toLowerCase();
    const a = tokens.slice(1);
    if (!mnem || mnem === 'nop') continue;

    const { base, cond } = separarCond(mnem);

    if (base === 'cmp') {
      const r1 = rvReg(a[0]);
      const op2Tok = a[1];
      const esImm = /^[+-]?\d+$/.test(op2Tok) || /^0x[0-9a-f]+$/i.test(op2Tok);
      ultimoCmp = {
        r1,
        op2: esImm ? parsearInt(op2Tok, 'Inmediato') : rvReg(op2Tok),
        esImm
      };
      continue;
    }

    if (base === 'mov' && cond !== 'al' && ultimoCmp) {
      const rd = rvReg(a[0]);
      const val = parsearInt(a[1], 'Inmediato');
      if (val === 1 && (cond === 'lt' || cond === 'lo')) {
        const esUnsigned = cond === 'lo';
        if (ultimoCmp.esImm) {
          emit(`addi x3, x0, ${ultimoCmp.op2}`);
          emit(`${esUnsigned ? 'sltu' : 'slt'} ${rd}, ${ultimoCmp.r1}, x3`);
        } else {
          emit(`${esUnsigned ? 'sltu' : 'slt'} ${rd}, ${ultimoCmp.r1}, ${ultimoCmp.op2}`);
        }
      }
      continue;
    }

    if (base === 'bl') { emit(`jal x1, ${a[0]}`); continue; }
    if (base === 'bx') { emit(`jalr x0, 0(${rvReg(a[0])})`); continue; }

    if (base === 'b') {
      const etq = a[0];
      if (cond === 'al') {
        emit(`beq x0, x0, ${etq}`);
      } else if (ultimoCmp) {
        const mapBranch = {
          eq: 'beq', ne: 'bne', lt: 'blt', ge: 'bge', lo: 'bltu', hs: 'bgeu'
        };
        const brRV = mapBranch[cond];
        if (!brRV) throw new Error(`Condición ARM '${cond}' no mapeable directamente a RV32I`);
        if (ultimoCmp.esImm) {
          emit(`addi x3, x0, ${ultimoCmp.op2}`);
          emit(`${brRV} ${ultimoCmp.r1}, x3, ${etq}`);
        } else {
          emit(`${brRV} ${ultimoCmp.r1}, ${ultimoCmp.op2}, ${etq}`);
        }
      }
      continue;
    }

    const ARM_A_RV_MEM = { ldr: 'lw', str: 'sw', ldrb: 'lbu', strb: 'sb', ldrh: 'lhu', strh: 'sh', ldrsb: 'lb', ldrsh: 'lh' };
    if (base in ARM_A_RV_MEM) {
      const rt = rvReg(a[0]);
      const rn = rvReg(a[1]);
      const off = a.length >= 3 ? parsearInt(a[2], 'Offset') : 0;
      emit(`${ARM_A_RV_MEM[base]} ${rt}, ${off}(${rn})`);
      continue;
    }

    if (base === 'add' || base === 'sub' || base === 'and' || base === 'orr' || base === 'eor') {
      const rd = rvReg(a[0]);
      const rn = rvReg(a[1]);
      const op2Tok = a[2];
      const esImm = /^[+-]?\d+$/.test(op2Tok) || /^0x[0-9a-f]+$/i.test(op2Tok);
      const rvOpMap = { add: 'add', sub: 'sub', and: 'and', orr: 'or', eor: 'xor' };
      const rvImmMap = { add: 'addi', and: 'andi', orr: 'ori', eor: 'xori' };

      if (esImm) {
        const imm = parsearInt(op2Tok, 'Inmediato');
        if (base === 'sub') {
          cargarInmRV('x3', -imm);
          emit(`add ${rd}, ${rn}, x3`);
        } else if (imm < -2048 || imm > 2047) {   // no cabe en 12 bits: se carga en x3 y se usa la forma de 3 registros
          cargarInmRV('x3', imm);
          emit(`${rvOpMap[base]} ${rd}, ${rn}, x3`);
        } else {
          emit(`${rvImmMap[base]} ${rd}, ${rn}, ${imm}`);
        }
      } else {
        emit(`${rvOpMap[base]} ${rd}, ${rn}, ${rvReg(op2Tok)}`);
      }
      continue;
    }

    if (base === 'mvn') {   // mvn rd, #imm  ->  rd = ~imm
      const rd = rvReg(a[0]);
      const op2Tok = a[1];
      if (!(/^[+-]?\d+$/.test(op2Tok) || /^0x[0-9a-f]+$/i.test(op2Tok))) throw new Error('mvn con registro no soportado');
      cargarInmRV(rd, ~parsearInt(op2Tok, 'Inmediato'));
      continue;
    }

    if (base === 'mov') {
      const rd = rvReg(a[0]);
      const op2Tok = a[1];
      const esImm = /^[+-]?\d+$/.test(op2Tok) || /^0x[0-9a-f]+$/i.test(op2Tok);
      if (esImm) {
        cargarInmRV(rd, parsearInt(op2Tok, 'Inmediato'));
      } else if (a.length >= 3) {
        const rn = rvReg(op2Tok);
        const modo = a[2].toLowerCase();
        const esImmShift = a[3] && (/^[+-]?\d+$/.test(a[3]) || /^0x[0-9a-f]+$/i.test(a[3]));
        if (esImmShift) {
          const sh = parsearInt(a[3], 'Shift') & 31;
          const sMap = { lsl: 'slli', lsr: 'srli', asr: 'srai' };
          emit(`${sMap[modo] || 'slli'} ${rd}, ${rn}, ${sh}`);
        } else {
          const rm = rvReg(a[3]);
          const rMap = { lsl: 'sll', lsr: 'srl', asr: 'sra' };
          emit(`${rMap[modo] || 'sll'} ${rd}, ${rn}, ${rm}`);
        }
      } else {
        emit(`add ${rd}, x0, ${rvReg(op2Tok)}`);
      }
      continue;
    }

    throw new Error('Traductor ARM → RISC-V: instrucción no soportada: ' + mnem);
  }

  return out.join('\n');
}

function traducirEntreArquitecturas(origen, destino, codigo, opts = {}) {
  const o = String(origen || '').toLowerCase();
  const d = String(destino || '').toLowerCase();
  const asmRV = normalizarARV(o, codigo);

  let asmDestino = asmRV;
  let wordsDestino = [];

  if (d === 'riscv') {
    asmDestino = asmRV;
    wordsDestino = ensamblar(asmDestino);
  } else if (d === 'mips') {
    asmDestino = riscvAMIPS(asmRV, { delaySlot: Boolean(opts.delaySlot) });
    wordsDestino = ensamblarMIPS(asmDestino);
  } else if (d === 'arm') {
    asmDestino = riscvAARM(asmRV);
    wordsDestino = ensamblarARM(asmDestino);
  } else {
    throw new Error('Arquitectura de destino no soportada: ' + destino);
  }

  return {
    asmRV,
    asmDestino,
    wordsDestino,
    hexDestino: aHex(wordsDestino),
    binDestino: aBin(wordsDestino)
  };
}