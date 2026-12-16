// ===== MOTORES DE EJECUCIÓN SOLO PARA PRUEBAS (no forman parte de la aplicación web) =====
// Sirven de oráculo para verificar el compilador, los ensambladores y el traductor desde node.

// Memoria de datos direccionada por byte (little-endian) sobre un arreglo de palabras de 32 bits.
// f3: 0 lb, 1 lh, 2 lw, 4 lbu, 5 lhu  (para escritura 0 sb, 1 sh, 2 sw)
function memLeerRV(mem, ad, f3) {
  const tam = 1 << (f3 & 3);
  if (ad < 0 || ad >= mem.length * 4 || (ad % tam)) throw new Error('Acceso a memoria de datos fuera de rango o no alineado: ' + ad);
  const w = mem[ad >> 2] | 0, sh = (ad & 3) * 8;
  switch (f3) {
    case 0: return (w << (24 - sh)) >> 24;       // lb  (extiende signo)
    case 1: return (w << (16 - sh)) >> 16;       // lh  (extiende signo)
    case 4: return (w >>> sh) & 0xFF;            // lbu (extiende con ceros)
    case 5: return (w >>> sh) & 0xFFFF;          // lhu (extiende con ceros)
    default: return w;                           // lw
  }
}

function memEscribirRV(mem, ad, f3, v) {
  const tam = 1 << (f3 & 3);
  if (ad < 0 || ad >= mem.length * 4 || (ad % tam)) throw new Error('Acceso a memoria de datos fuera de rango o no alineado: ' + ad);
  if (tam === 4) { mem[ad >> 2] = v | 0; return; }
  const sh = (ad & 3) * 8, m = (tam === 1 ? 0xFF : 0xFFFF) << sh;
  mem[ad >> 2] = ((mem[ad >> 2] & ~m) | ((v << sh) & m)) | 0;
}

// ===== EJECUTOR RV32I (para comprobar el resultado) =====
function ejecutar(words, max = 200000) {
  const x = new Array(32).fill(0), mem = new Array(512).fill(0); let pc = 0, pasos = 0;
  const ix = ad => { if ((ad & 3) || ad < 0 || ad >= 2048) throw new Error('Acceso a memoria no válido: ' + ad); return ad >> 2; };
  while (pc / 4 < words.length && pasos++ < max) {
    const w = words[pc / 4], op = w & 0x7f, rd = (w >> 7) & 31, f3 = (w >> 12) & 7;
    const a = x[(w >> 15) & 31], b = x[(w >> 20) & 31], f7 = w >>> 25;
    let npc = pc + 4, r = null;
    const alu = (y, alt) => [
      alt ? a - y : a + y,
      a << (y & 31),
      a < y ? 1 : 0,
      (a >>> 0) < (y >>> 0) ? 1 : 0,
      a ^ y,
      alt ? a >> (y & 31) : a >>> (y & 31),
      a | y,
      a & y
    ][f3];

    if (op === 0x33) r = alu(b, f7 === 0x20);
    else if (op === 0x13) r = alu(w >> 20, f3 === 5 ? (w >>> 30) & 1 : 0);
    else if (op === 0x03) r = memLeerRV(mem, (a + (w >> 20)) | 0, f3);
    else if (op === 0x23) memEscribirRV(mem, (a + ((((w >> 25) << 5) | ((w >> 7) & 31)) << 20 >> 20)) | 0, f3, b);
    else if (op === 0x63) {
      const rawOff = (((w >> 31) & 1) << 12) | (((w >> 7) & 1) << 11) | (((w >> 25) & 0x3F) << 5) | (((w >> 8) & 0xF) << 1);
      const off = (rawOff << 19) >> 19;
      const cond = {
        0: a === b,
        1: a !== b,
        4: a < b,
        5: a >= b,
        6: (a >>> 0) < (b >>> 0),
        7: (a >>> 0) >= (b >>> 0)
      }[f3];
      if (cond) { if (off === 0) break; npc = pc + off; } // salto a sí mismo = fin del programa
    } else if (op === 0x37) {
      r = (w & 0xFFFFF000) | 0;
    } else if (op === 0x17) {
      r = (pc + (w & 0xFFFFF000)) | 0;   // auipc: rd = pc + (imm20 << 12)
    } else if (op === 0x6F) {
      const b20 = (w >>> 31) & 1;
      const b19_12 = (w >> 12) & 0xFF;
      const b11 = (w >> 20) & 1;
      const b10_1 = (w >> 21) & 0x3FF;
      const rawOff = (b20 << 20) | (b19_12 << 12) | (b11 << 11) | (b10_1 << 1);
      const off = (rawOff << 11) >> 11;
      r = pc + 4;
      npc = pc + off;
    } else if (op === 0x67 && f3 === 0) {
      r = pc + 4;
      npc = (a + (w >> 20)) & ~1;
    } else throw new Error('Instrucción no reconocida: 0x' + w.toString(16));

    if (r !== null && rd) x[rd] = r | 0;
    pc = npc;
  }
  return { x, mem, pasos };
}

// ===== 3) EJECUTOR MIPS32 (para comprobar el resultado) =====
// Con delaySlot=true la instrucción que sigue a un salto se ejecuta ANTES de saltar (MIPS real).
function ejecutarMIPS(words, { delaySlot = true, max = 200000 } = {}) {
  const r = new Array(32).fill(0), mem = new Array(512).fill(0);
  let pc = 0, npc = 4, pasos = 0, stop = null;
  const ix = ad => { if ((ad & 3) || ad < 0 || ad >= 2048) throw new Error('Acceso a memoria no válido: ' + ad); return ad >> 2; };
  const ov = v => { if (v !== (v | 0)) throw new Error('Desbordamiento aritmético (add/sub/addi)'); return v; };
  while (pc / 4 < words.length && pasos++ < max) {
    const w = words[pc >> 2], op = w >>> 26, rs = (w >>> 21) & 31, rt = (w >>> 16) & 31, rd = (w >>> 11) & 31, sh = (w >>> 6) & 31;
    const a = r[rs], b = r[rt], imm = (w << 16) >> 16, uimm = w & 0xFFFF;
    let tgt = null, dst = null, val = 0;
    if (op === 0) {
      dst = rd;
      switch (w & 63) {
        case 0x00: val = b << sh; break;
        case 0x02: val = b >>> sh; break;
        case 0x03: val = b >> sh; break;
        case 0x04: val = b << (a & 31); break;
        case 0x06: val = b >>> (a & 31); break;
        case 0x07: val = b >> (a & 31); break;
        case 0x08: dst = null; tgt = a >>> 0; break;                       // jr
        case 0x20: val = ov(a + b); break;
        case 0x21: val = a + b; break;
        case 0x22: val = ov(a - b); break;
        case 0x23: val = a - b; break;
        case 0x24: val = a & b; break;
        case 0x25: val = a | b; break;
        case 0x26: val = a ^ b; break;
        case 0x27: val = ~(a | b); break;
        case 0x2a: val = a < b ? 1 : 0; break;
        case 0x2b: val = (a >>> 0) < (b >>> 0) ? 1 : 0; break;
        default: throw new Error('Instrucción no reconocida: 0x' + w.toString(16));
      }
    } else if (op === 2 || op === 3) {
      if (op === 3) { dst = 31; val = delaySlot ? pc + 8 : pc + 4; }   // dirección de retorno
      tgt = (((pc + 4) & 0xF0000000) | ((w & 0x3FFFFFF) << 2)) >>> 0;
    } else if (op === 4 || op === 5) { if ((a === b) === (op === 4)) tgt = pc + 4 + (imm << 2); }
    else {
      dst = rt;
      switch (op) {
        case 0x08: val = ov(a + imm); break;
        case 0x09: val = a + imm; break;
        case 0x0a: val = a < imm ? 1 : 0; break;
        case 0x0b: val = (a >>> 0) < (imm >>> 0) ? 1 : 0; break;           // el inmediato se extiende con signo y se compara sin signo
        case 0x0c: val = a & uimm; break;
        case 0x0d: val = a | uimm; break;
        case 0x0e: val = a ^ uimm; break;
        case 0x0f: val = uimm << 16; break;
        case 0x20: val = memLeerRV(mem, a + imm, 0); break;   // lb
        case 0x21: val = memLeerRV(mem, a + imm, 1); break;   // lh
        case 0x23: val = memLeerRV(mem, a + imm, 2); break;   // lw
        case 0x24: val = memLeerRV(mem, a + imm, 4); break;   // lbu
        case 0x25: val = memLeerRV(mem, a + imm, 5); break;   // lhu
        case 0x28: memEscribirRV(mem, a + imm, 0, b); dst = null; break;   // sb
        case 0x29: memEscribirRV(mem, a + imm, 1, b); dst = null; break;   // sh
        case 0x2b: memEscribirRV(mem, a + imm, 2, b); dst = null; break;   // sw
        default: throw new Error('Instrucción no reconocida: 0x' + w.toString(16));
      }
    }
    if (dst) r[dst] = val | 0;
    if (stop === 1) break;                                  // el slot de retardo del salto final ya se ejecutó
    if (tgt !== null && tgt === pc) { if (!delaySlot) break; stop = 1; }   // salto a sí mismo = fin del programa
    if (delaySlot) { pc = npc; npc = tgt !== null ? tgt : npc + 4; }
    else { pc = tgt !== null ? tgt : pc + 4; npc = pc + 4; }
  }
  return { r, mem, pasos };
}

// ===== COMPROBACIÓN: ¿MIPS terminó con el mismo estado que RISC-V? =====
// rv = { x, mem } (ejecutor RISC-V), mp = { r, mem } (ejecutor MIPS). Devuelve la lista de diferencias.
// opciones.datos: bytes de memoria estática a comparar (la pila contiene direcciones de retorno que difieren entre ISAs)
// opciones.regs: lista de registros RISC-V a comparar (por omisión todos menos x1/ra, cuya dirección depende de la ISA)
function compararRVconMIPS(rv, mp, { datos = null, regs = null } = {}) {
  const dif = [];
  for (const n of (regs || Array.from({ length: 32 }, (_, i) => i).filter(i => i !== 1))) {
    const m = MAPA_RV_MIPS[n];
    if (m !== undefined && rv.x[n] !== mp.r[m]) dif.push(`x${n} = ${rv.x[n]}  pero  ${nombreMIPS(m)} = ${mp.r[m]}`);
  }
  const nPal = datos === null ? rv.mem.length : Math.ceil(datos / 4);
  for (let i = 0; i < nPal; i++)
    if (rv.mem[i] !== mp.mem[i]) dif.push(`mem[${i * 4}]: RISC-V = ${rv.mem[i]}  pero  MIPS = ${mp.mem[i]}`);
  return dif;
}

// ===== 4) EJECUTOR ARM32 (32 bits) =====
function ejecutarARM(words, max = 200000) {
  const r = new Array(16).fill(0);
  const mem = new Array(512).fill(0);
  let N = 0, Z = 0, C = 0, V = 0;
  let pc = 0, pasos = 0;

  const ix = ad => {
    if ((ad & 3) || ad < 0 || ad >= 2048) throw new Error('Acceso a memoria ARM no válido: ' + ad);
    return ad >> 2;
  };

  function cumpleCond(code) {
    switch (code) {
      case 0x0: return Z === 1;
      case 0x1: return Z === 0;
      case 0x2: return C === 1;
      case 0x3: return C === 0;
      case 0x4: return N === 1;
      case 0x5: return N === 0;
      case 0x6: return V === 1;
      case 0x7: return V === 0;
      case 0x8: return C === 1 && Z === 0;
      case 0x9: return C === 0 || Z === 1;
      case 0xa: return N === V;
      case 0xb: return N !== V;
      case 0xc: return Z === 0 && N === V;
      case 0xd: return Z === 1 || N !== V;
      case 0xe: return true;
      default: return false;
    }
  }

  function setNZ(val32) {
    const s = val32 | 0;
    N = s < 0 ? 1 : 0;
    Z = s === 0 ? 1 : 0;
  }

  while (pc / 4 < words.length && pasos++ < max) {
    const w = words[pc >>> 2];
    const condCode = (w >>> 28) & 0xF;
    let npc = (pc + 4) >>> 0;

    if (!cumpleCond(condCode)) {
      pc = npc;
      continue;
    }

    const grp = (w >>> 26) & 0x3;

    if ((w & 0x0FFFFFF0) === 0x012FFF10) {            // bx Rm
      npc = r[w & 15] >>> 0;
    } else if (((w >>> 25) & 0x7) === 0x5) {
      const raw24 = w & 0xFFFFFF;
      const relWords = (raw24 << 8) >> 8;
      const dest = (pc + 8 + (relWords << 2)) >>> 0;
      if (dest === pc) break;
      if ((w >>> 24) & 1) r[14] = (pc + 4) | 0;       // bl: lr = dirección de retorno
      npc = dest;
    } else if (grp === 0x1 && ((w >>> 25) & 1) === 0) {
      const isLoad = ((w >>> 20) & 1) === 1;
      const uBit = ((w >>> 23) & 1) === 1;
      const rn = (w >>> 16) & 0xF;
      const rt = (w >>> 12) & 0xF;
      const mag = w & 0xFFF;
      const baseVal = rn === 15 ? (pc + 8) : r[rn];
      const addr = (baseVal + (uBit ? mag : -mag)) | 0;
      if (((w >>> 22) & 1) === 1) {   // LDRB / STRB
        if (isLoad) r[rt] = memLeerRV(mem, addr, 4);
        else memEscribirRV(mem, addr, 0, r[rt] | 0);
      } else {
        const wordIdx = ix(addr);
        if (isLoad) {
          const loaded = mem[wordIdx] | 0;
          if (rt === 15) npc = loaded >>> 0;
          else r[rt] = loaded;
        } else {
          const storeVal = rt === 15 ? ((pc + 8) | 0) : (r[rt] | 0);
          mem[wordIdx] = storeVal;
        }
      }
    } else if (esTransferenciaExtARM(w)) {   // LDRH / STRH / LDRSB / LDRSH
      const isLoad = ((w >>> 20) & 1) === 1, sBit = (w >>> 6) & 1, hBit = (w >>> 5) & 1;
      const rn = (w >>> 16) & 0xF, rt = (w >>> 12) & 0xF;
      const mag = (((w >>> 8) & 0xF) << 4) | (w & 0xF);
      const addr = ((rn === 15 ? (pc + 8) : r[rn]) + (((w >>> 23) & 1) ? mag : -mag)) | 0;
      if (isLoad) r[rt] = memLeerRV(mem, addr, sBit ? (hBit ? 1 : 0) : 5);
      else memEscribirRV(mem, addr, 1, r[rt] | 0);
    } else if (grp === 0x0) {
      const isImm = ((w >>> 25) & 1) === 1;
      const opcode = (w >>> 21) & 0xF;
      const sBit = ((w >>> 20) & 1) === 1;
      const rn = (w >>> 16) & 0xF;
      const rd = (w >>> 12) & 0xF;
      const op1Val = rn === 15 ? (pc + 8) : r[rn];

      let op2Val = 0;
      let shiftCarry = C;

      if (isImm) {
        const rot = (w >>> 8) & 0xF;
        const imm8 = w & 0xFF;
        op2Val = decodificarImmARM(rot, imm8) | 0;
        if (rot !== 0) shiftCarry = (op2Val >>> 31) & 1;
      } else {
        const rm = w & 0xF;
        const shType = (w >>> 5) & 0x3;
        const baseRm = rm === 15 ? (pc + 8) : r[rm];
        const shVal = ((w >>> 4) & 1) === 1 ? (r[(w >>> 8) & 0xF] & 31) : ((w >>> 7) & 0x1F);

        if (shVal === 0) {
          op2Val = baseRm | 0;
        } else if (shType === 0) {
          shiftCarry = (baseRm >>> (32 - shVal)) & 1;
          op2Val = (baseRm << shVal) | 0;
        } else if (shType === 1) {
          shiftCarry = (baseRm >>> (shVal - 1)) & 1;
          op2Val = (baseRm >>> shVal) | 0;
        } else if (shType === 2) {
          shiftCarry = (baseRm >> (shVal - 1)) & 1;
          op2Val = (baseRm >> shVal) | 0;
        } else {
          op2Val = (((baseRm >>> shVal) | (baseRm << (32 - shVal)))) | 0;
          shiftCarry = (op2Val >>> 31) & 1;
        }
      }

      let resVal = 0;
      let writeRd = true;

      switch (opcode) {
        case 0x0:
          resVal = (op1Val & op2Val) | 0;
          if (sBit) { setNZ(resVal); C = shiftCarry; }
          break;
        case 0x1:
          resVal = (op1Val ^ op2Val) | 0;
          if (sBit) { setNZ(resVal); C = shiftCarry; }
          break;
        case 0x2:
          resVal = (op1Val - op2Val) | 0;
          if (sBit) {
            setNZ(resVal);
            C = (op1Val >>> 0) >= (op2Val >>> 0) ? 1 : 0;
            V = (((op1Val ^ op2Val) & (op1Val ^ resVal)) >>> 31) & 1;
          }
          break;
        case 0x3:
          resVal = (op2Val - op1Val) | 0;
          if (sBit) {
            setNZ(resVal);
            C = (op2Val >>> 0) >= (op1Val >>> 0) ? 1 : 0;
            V = (((op2Val ^ op1Val) & (op2Val ^ resVal)) >>> 31) & 1;
          }
          break;
        case 0x4:
          resVal = (op1Val + op2Val) | 0;
          if (sBit) {
            setNZ(resVal);
            C = ((op1Val >>> 0) + (op2Val >>> 0)) > 0xFFFFFFFF ? 1 : 0;
            V = ((~(op1Val ^ op2Val) & (op1Val ^ resVal)) >>> 31) & 1;
          }
          break;
        case 0x8:
          resVal = (op1Val & op2Val) | 0;
          setNZ(resVal); C = shiftCarry; writeRd = false;
          break;
        case 0x9:
          resVal = (op1Val ^ op2Val) | 0;
          setNZ(resVal); C = shiftCarry; writeRd = false;
          break;
        case 0xa:
          resVal = (op1Val - op2Val) | 0;
          setNZ(resVal);
          C = (op1Val >>> 0) >= (op2Val >>> 0) ? 1 : 0;
          V = (((op1Val ^ op2Val) & (op1Val ^ resVal)) >>> 31) & 1;
          writeRd = false;
          break;
        case 0xb:
          resVal = (op1Val + op2Val) | 0;
          setNZ(resVal);
          C = ((op1Val >>> 0) + (op2Val >>> 0)) > 0xFFFFFFFF ? 1 : 0;
          V = ((~(op1Val ^ op2Val) & (op1Val ^ resVal)) >>> 31) & 1;
          writeRd = false;
          break;
        case 0xc:
          resVal = (op1Val | op2Val) | 0;
          if (sBit) { setNZ(resVal); C = shiftCarry; }
          break;
        case 0xd:
          resVal = op2Val | 0;
          if (sBit) { setNZ(resVal); C = shiftCarry; }
          break;
        case 0xe:
          resVal = (op1Val & ~op2Val) | 0;
          if (sBit) { setNZ(resVal); C = shiftCarry; }
          break;
        case 0xf:
          resVal = (~op2Val) | 0;
          if (sBit) { setNZ(resVal); C = shiftCarry; }
          break;
        default:
          throw new Error('Opcode ARM no soportado: 0x' + opcode.toString(16));
      }

      if (writeRd) {
        if (rd === 15) npc = resVal >>> 0;
        else r[rd] = resVal | 0;
      }
    } else {
      throw new Error('Instrucción ARM32 no reconocida: 0x' + w.toString(16));
    }

    r[0] = 0;
    pc = npc;
  }

  return { r, mem, pasos, flags: { N, Z, C, V } };
}

// ===== 5) COMPROBACIÓN: ¿ARM32 terminó con el mismo estado que RISC-V? =====
// opciones.mapa: asignación de registros devuelta por riscvAARMDetallado (necesaria si hubo reasignación/derrame)
// opciones.datos: bytes de memoria estática a comparar (la pila y el área de derrame se excluyen)
function compararRVconARM(rv, arm, vars = null, { mapa = null, datos = null } = {}) {
  const dif = [];
  const regsUsados = vars
    ? Object.values(vars).map(r => +r.slice(1))
    : Array.from({ length: 23 }, (_, i) => i + 5);

  for (const n of regsUsados) {
    const v = mapa ? valorRegARM(mapa, n, arm) : (MAPA_RV_ARM[n] !== undefined ? arm.r[MAPA_RV_ARM[n]] : undefined);
    if (v !== undefined && rv.x[n] !== v) {
      dif.push(`x${n} = ${rv.x[n]}  pero  ARM = ${v}`);
    }
  }
  const nPal = datos === null ? Math.min(rv.mem.length, ARM_SPILL_BASE / 4) : Math.ceil(datos / 4);
  for (let i = 0; i < nPal; i++) {
    if (rv.mem[i] !== arm.mem[i]) {
      dif.push(`mem[${i * 4}]: RISC-V = ${rv.mem[i]}  pero  ARM = ${arm.mem[i]}`);
    }
  }
  return dif;
}
// ===== PROCESADOR MONOCICLO RV32I (32 BITS) =====
// Basado en el modelo de las diapositivas de Arquitectura y Organización de Computadoras:
// PC -> Memoria de programa -> Decodificador + Unidad de Control (CU) ->
// Banco de registros (RF) + Sign/Imm Extend -> ALU -> Memoria de datos (DM).

const ALU_CODIGOS = {
  suma:  '0000',
  resta: '0001',
  sll:   '0010',
  slt:   '0100',
  sltu:  '0110',
  seq:   '0111',
  xor:   '1000',
  srl:   '1010',
  sra:   '1011',
  or:    '1100',
  and:   '1110'
};

function extenderSigno(valor, bits) {
  const shift = 32 - bits;
  return (valor << shift) >> shift;
}

function decodificarInstruccionRV(w) {
  const word = w >>> 0;
  const opcode = word & 0x7f;
  const rd = (word >>> 7) & 31;
  const funct3 = (word >>> 12) & 7;
  const rs1 = (word >>> 15) & 31;
  const rs2 = (word >>> 20) & 31;
  const funct7 = word >>> 25;

  // Inmediato tipo I (12 bits)
  const immI = extenderSigno((word >>> 20) & 0xfff, 12);

  // Inmediato tipo S (12 bits)
  const rawImmS = (((word >>> 25) & 0x7f) << 5) | ((word >>> 7) & 0x1f);
  const immS = extenderSigno(rawImmS, 12);

  // Inmediato tipo B (13 bits, múltiplo de 2)
  const b12 = (word >>> 31) & 1;
  const b10_5 = (word >>> 25) & 0x3f;
  const b4_1 = (word >>> 8) & 0xf;
  const b11 = (word >>> 7) & 1;
  const rawImmB = (b12 << 12) | (b11 << 11) | (b10_5 << 5) | (b4_1 << 1);
  const immB = extenderSigno(rawImmB, 13);

  // Inmediato tipo U (20 bits superiores)
  const immU = (word & 0xfffff000) | 0;

  // Inmediato tipo J (21 bits, múltiplo de 2)
  const j20 = (word >>> 31) & 1;
  const j19_12 = (word >>> 12) & 0xff;
  const j11 = (word >>> 20) & 1;
  const j10_1 = (word >>> 21) & 0x3ff;
  const rawImmJ = (j20 << 20) | (j19_12 << 12) | (j11 << 11) | (j10_1 << 1);
  const immJ = extenderSigno(rawImmJ, 21);

  return { word, opcode, rd, funct3, rs1, rs2, funct7, immI, immS, immB, immU, immJ };
}

function unidadDeControlRV(dec) {
  // Señales inspiradas en el procesador monociclo de las diapositivas:
  // wer: escritura en banco de registros
  // wem: escritura en memoria de datos
  // alu_src: 0 = registro rs2, 1 = inmediato
  // alu2reg: 0 = resultado ALU, 1 = dato leído de memoria de datos
  // imm_rd: 0 = rd (bits 11:7), 1 = rs2 (bits 24:20)
  // branch: 1 si es salto condicional tipo B
  // br_neg: 1 si invierte la condición (bne, bge, bgeu)
  // pc_sel: 'next4' | 'branch' | 'jal' | 'jalr'
  const ctrl = {
    wer: 0,
    wem: 0,
    alu_src: 0,
    alu2reg: 0,
    imm_rd: 0,
    branch: 0,
    br_neg: 0,
    alu_op: ALU_CODIGOS.suma,
    alu_nombre: 'suma',
    pc_sel: 'next4',
    mnem: 'nop'
  };

  const { opcode, funct3, funct7, rd, rs1, rs2, immI, immS, immB, immU, immJ } = dec;

  if (opcode === 0x33) {
    // Tipo R
    ctrl.wer = 1;
    ctrl.alu_src = 0;
    const rMap = {
      '0_0': ['suma', 'add'],
      '32_0': ['resta', 'sub'],
      '0_1': ['sll', 'sll'],
      '0_2': ['slt', 'slt'],
      '0_3': ['sltu', 'sltu'],
      '0_4': ['xor', 'xor'],
      '0_5': ['srl', 'srl'],
      '32_5': ['sra', 'sra'],
      '0_6': ['or', 'or'],
      '0_7': ['and', 'and']
    };
    const found = rMap[`${funct7}_${funct3}`];
    if (found) {
      ctrl.alu_nombre = found[0];
      ctrl.alu_op = ALU_CODIGOS[found[0]];
      ctrl.mnem = `${found[1]} x${rd}, x${rs1}, x${rs2}`;
    }
  } else if (opcode === 0x13) {
    // Tipo I aritmético/lógico/desplazamiento
    ctrl.wer = 1;
    ctrl.alu_src = 1;
    if (funct3 === 0) {
      ctrl.alu_nombre = 'suma';
      ctrl.alu_op = ALU_CODIGOS.suma;
      ctrl.mnem = `addi x${rd}, x${rs1}, ${immI}`;
    } else if (funct3 === 1) {
      ctrl.alu_nombre = 'sll';
      ctrl.alu_op = ALU_CODIGOS.sll;
      ctrl.mnem = `slli x${rd}, x${rs1}, ${rs2}`;
    } else if (funct3 === 2) {
      ctrl.alu_nombre = 'slt';
      ctrl.alu_op = ALU_CODIGOS.slt;
      ctrl.mnem = `slti x${rd}, x${rs1}, ${immI}`;
    } else if (funct3 === 3) {
      ctrl.alu_nombre = 'sltu';
      ctrl.alu_op = ALU_CODIGOS.sltu;
      ctrl.mnem = `sltiu x${rd}, x${rs1}, ${immI}`;
    } else if (funct3 === 4) {
      ctrl.alu_nombre = 'xor';
      ctrl.alu_op = ALU_CODIGOS.xor;
      ctrl.mnem = `xori x${rd}, x${rs1}, ${immI}`;
    } else if (funct3 === 5 && funct7 === 0) {
      ctrl.alu_nombre = 'srl';
      ctrl.alu_op = ALU_CODIGOS.srl;
      ctrl.mnem = `srli x${rd}, x${rs1}, ${rs2}`;
    } else if (funct3 === 5 && funct7 === 0x20) {
      ctrl.alu_nombre = 'sra';
      ctrl.alu_op = ALU_CODIGOS.sra;
      ctrl.mnem = `srai x${rd}, x${rs1}, ${rs2}`;
    } else if (funct3 === 6) {
      ctrl.alu_nombre = 'or';
      ctrl.alu_op = ALU_CODIGOS.or;
      ctrl.mnem = `ori x${rd}, x${rs1}, ${immI}`;
    } else if (funct3 === 7) {
      ctrl.alu_nombre = 'and';
      ctrl.alu_op = ALU_CODIGOS.and;
      ctrl.mnem = `andi x${rd}, x${rs1}, ${immI}`;
    }
  } else if (opcode === 0x03 && [0, 1, 2, 4, 5].includes(funct3)) {
    // lb / lh / lw / lbu / lhu  (funct3 = tamaño + extensión signo/ceros)
    ctrl.wer = 1;
    ctrl.wem = 0;
    ctrl.alu_src = 1;
    ctrl.alu2reg = 1;
    ctrl.alu_nombre = 'suma';
    ctrl.alu_op = ALU_CODIGOS.suma;
    ctrl.mnem = `${{ 0: 'lb', 1: 'lh', 2: 'lw', 4: 'lbu', 5: 'lhu' }[funct3]} x${rd}, ${immI}(x${rs1})`;
  } else if (opcode === 0x23 && [0, 1, 2].includes(funct3)) {
    // sb / sh / sw
    ctrl.wer = 0;
    ctrl.wem = 1;
    ctrl.alu_src = 1;
    ctrl.imm_rd = 1;
    ctrl.alu_nombre = 'suma';
    ctrl.alu_op = ALU_CODIGOS.suma;
    ctrl.mnem = `${{ 0: 'sb', 1: 'sh', 2: 'sw' }[funct3]} x${rs2}, ${immS}(x${rs1})`;
  } else if (opcode === 0x63) {
    // Tipo B (saltos condicionales)
    ctrl.wer = 0;
    ctrl.wem = 0;
    ctrl.alu_src = 0;
    ctrl.branch = 1;
    const bMap = {
      0: ['seq', 0, 'beq'],
      1: ['seq', 1, 'bne'],
      4: ['slt', 0, 'blt'],
      5: ['slt', 1, 'bge'],
      6: ['sltu', 0, 'bltu'],
      7: ['sltu', 1, 'bgeu']
    };
    const info = bMap[funct3] || ['seq', 0, 'beq'];
    ctrl.alu_nombre = info[0];
    ctrl.alu_op = ALU_CODIGOS[info[0]];
    ctrl.br_neg = info[1];
    ctrl.mnem = `${info[2]} x${rs1}, x${rs2}, ${immB}`;
  } else if (opcode === 0x37) {
    // lui
    ctrl.wer = 1;
    ctrl.alu_src = 1;
    ctrl.alu_nombre = 'suma';
    ctrl.alu_op = ALU_CODIGOS.suma;
    ctrl.mnem = `lui x${rd}, ${immU >>> 12}`;
  } else if (opcode === 0x17) {
    // auipc: rd = PC + (imm20 << 12); la ALU suma PC con el inmediato U
    ctrl.wer = 1;
    ctrl.alu_src = 1;
    ctrl.alu_nombre = 'suma';
    ctrl.alu_op = ALU_CODIGOS.suma;
    ctrl.mnem = `auipc x${rd}, ${immU >>> 12}`;
  } else if (opcode === 0x6f) {
    // jal
    ctrl.wer = 1;
    ctrl.pc_sel = 'jal';
    ctrl.mnem = `jal x${rd}, ${immJ}`;
  } else if (opcode === 0x67 && funct3 === 0) {
    // jalr
    ctrl.wer = 1;
    ctrl.alu_src = 1;
    ctrl.pc_sel = 'jalr';
    ctrl.alu_nombre = 'suma';
    ctrl.alu_op = ALU_CODIGOS.suma;
    ctrl.mnem = `jalr x${rd}, ${immI}(x${rs1})`;
  }

  return ctrl;
}

function ejecutarALU(opNombre, a, b) {
  const sa = a | 0;
  const sb = b | 0;
  const ua = sa >>> 0;
  const ub = sb >>> 0;

  switch (opNombre) {
    case 'suma':  return (sa + sb) | 0;
    case 'resta': return (sa - sb) | 0;
    case 'sll':   return (sa << (ub & 31)) | 0;
    case 'slt':   return sa < sb ? 1 : 0;
    case 'sltu':  return ua < ub ? 1 : 0;
    case 'seq':   return sa === sb ? 1 : 0;
    case 'xor':   return (sa ^ sb) | 0;
    case 'srl':   return (ua >>> (ub & 31)) | 0;
    case 'sra':   return (sa >> (ub & 31)) | 0;
    case 'or':    return (sa | sb) | 0;
    case 'and':   return (sa & sb) | 0;
    default:      return 0;
  }
}

// Simula el procesador monociclo paso a paso y guarda cada ciclo en un arreglo
function simularProcesadorMonociclo(words, maxCiclos = 200000) {
  const x = new Array(32).fill(0);
  const mem = new Array(512).fill(0);
  const ciclos = [];
  let pc = 0;
  let cicloNum = 0;

  const ix = ad => {
    if ((ad & 3) || ad < 0 || ad >= 2048) {
      throw new Error('Acceso a memoria de datos fuera de rango o no alineado: ' + ad);
    }
    return ad >> 2;
  };

  while (pc >= 0 && (pc >> 2) < words.length && cicloNum < maxCiclos) {
    cicloNum++;
    const word = words[pc >> 2] >>> 0;
    const dec = decodificarInstruccionRV(word);
    const ctrl = unidadDeControlRV(dec);

    const do1 = x[dec.rs1] | 0;
    const do2 = x[dec.rs2] | 0;

    let inmediato = dec.immI;
    if (dec.opcode === 0x23) inmediato = dec.immS;
    else if (dec.opcode === 0x37 || dec.opcode === 0x17) inmediato = dec.immU;

    let aluInA = do1;
    let aluInB = ctrl.alu_src === 1 ? inmediato : do2;
    if (dec.opcode === 0x37) {
      aluInA = 0;
      aluInB = dec.immU;
    } else if (dec.opcode === 0x17) {
      aluInA = pc | 0;
      aluInB = dec.immU;
    }

    const aluRes = ejecutarALU(ctrl.alu_nombre, aluInA, aluInB) | 0;
    const lsbCond = aluRes & 1;
    const saltoCondCumplido = ctrl.branch === 1 ? (ctrl.br_neg === 1 ? (lsbCond === 0) : (lsbCond === 1)) : false;

    // Detección de salto a sí mismo (bucle final 'fin: beq x0, x0, fin')
    if (ctrl.branch === 1 && saltoCondCumplido && dec.immB === 0) {
      ciclos.push({
        ciclo: cicloNum,
        pc,
        instrHex: '0x' + word.toString(16).padStart(8, '0'),
        mnem: ctrl.mnem,
        ctrl,
        aluInA,
        aluInB,
        aluRes,
        saltoTomado: false,
        finDetectado: true,
        xSnapshot: x.slice()
      });
      break;
    }

    let datoEscrito = aluRes;
    if (dec.opcode === 0x03) {
      datoEscrito = memLeerRV(mem, aluRes, dec.funct3);
    } else if (dec.opcode === 0x23) {
      memEscribirRV(mem, aluRes, dec.funct3, do2);
    } else if (ctrl.pc_sel === 'jal' || ctrl.pc_sel === 'jalr') {
      datoEscrito = (pc + 4) | 0;
    }

    if (ctrl.wer === 1 && dec.rd !== 0) {
      x[dec.rd] = datoEscrito | 0;
    }
    x[0] = 0;

    let nextPc = (pc + 4) | 0;
    let saltoTomado = false;
    if (ctrl.pc_sel === 'jal') {
      nextPc = (pc + dec.immJ) | 0;
      saltoTomado = true;
    } else if (ctrl.pc_sel === 'jalr') {
      nextPc = ((do1 + dec.immI) & ~1) | 0;
      saltoTomado = true;
    } else if (ctrl.branch === 1 && saltoCondCumplido) {
      nextPc = (pc + dec.immB) | 0;
      saltoTomado = true;
    }

    ciclos.push({
      ciclo: cicloNum,
      pc,
      nextPc,
      instrHex: '0x' + word.toString(16).padStart(8, '0'),
      mnem: ctrl.mnem,
      ctrl,
      aluInA,
      aluInB,
      aluRes,
      saltoTomado,
      finDetectado: false,
      xSnapshot: x.slice()
    });

    pc = nextPc;
  }

  return { ciclos, x, mem, totalCiclos: ciclos.length };
}

// Genera un código VHDL completo del procesador monociclo RV32I

// ===== PROCESADOR SEGMENTADO RV32I (5 ETAPAS: IF, ID, EX, MEM, WB) =====
// Incluye Forwarding (EX/MEM y MEM/WB -> EX), Load-Use Stall y Branch Flush.

function crearBurbuja(pc = 0) {
  const nopWord = 0x00000013; // addi x0, x0, 0
  const dec = decodificarInstruccionRV(nopWord);
  const ctrl = unidadDeControlRV(dec);
  return {
    idInst: null,
    pc,
    word: nopWord,
    instrHex: '0x00000013',
    mnem: 'nop',
    dec,
    ctrl,
    val1: 0,
    val2: 0,
    aluInA: 0,
    aluInB: 0,
    aluRes: 0,
    saltoTomado: false,
    nextPc: (pc + 4) | 0,
    datoLeido: 0,
    datoWB: 0,
    fwdA: 'NONE',
    fwdB: 'NONE',
    esBurbuja: true,
    esFin: false
  };
}

function simularPipeline5Etapas(words, maxCiclos = 200000) {
  const x = new Array(32).fill(0);
  const mem = new Array(512).fill(0);
  const ciclos = [];
  const ganttFilas = []; // { idInst, pcHex, mnem, etapasPorCiclo: {} }

  let pc = 0;
  let cicloNum = 0;
  let stalls = 0;
  let flushes = 0;
  let instCompletadas = 0;
  let seqInst = 0;

  let ifId = crearBurbuja(0);
  let idEx = crearBurbuja(0);
  let exMem = crearBurbuja(0);
  let memWb = crearBurbuja(0);

  const ix = ad => {
    if ((ad & 3) || ad < 0 || ad >= 2048) {
      throw new Error('Acceso a memoria de datos fuera de rango o no alineado: ' + ad);
    }
    return ad >> 2;
  };

  const registrarGantt = (etapaObj, cicloActual, etiquetaEtapa) => {
    if (!etapaObj || etapaObj.esBurbuja || etapaObj.idInst == null) return;
    let fila = ganttFilas.find(f => f.idInst === etapaObj.idInst);
    if (!fila) {
      fila = {
        idInst: etapaObj.idInst,
        pcHex: '0x' + (etapaObj.pc >>> 0).toString(16).padStart(4, '0'),
        mnem: etapaObj.mnem,
        etapas: {}
      };
      ganttFilas.push(fila);
    }
    fila.etapas[cicloActual] = etiquetaEtapa;
  };

  while (cicloNum < maxCiclos) {
    // Condición de parada cuando se alcanza el bucle final en ID y no queda trabajo útil en pipeline
    const todoVacio =
      ifId.esBurbuja && idEx.esBurbuja && exMem.esBurbuja && memWb.esBurbuja &&
      ((pc >> 2) >= words.length || (pc >> 2) < 0);

    if (cicloNum > 0 && todoVacio) break;
    cicloNum++;

    const busesActivos = new Set();

    // --- 1. WB (Write Back) ---
    const wbActual = memWb;
    if (!wbActual.esBurbuja) {
      registrarGantt(wbActual, cicloNum, 'WB');
      if (wbActual.ctrl.wer === 1 && wbActual.dec.rd !== 0) {
        x[wbActual.dec.rd] = wbActual.datoWB | 0;
        x[0] = 0;
        busesActivos.add('wb_write');
      }
      instCompletadas++;
    }

    // --- 2. MEM (Memory & Resolución de salto) ---
    const memActual = exMem;
    let nextMemWb = crearBurbuja(memActual.pc);
    let branchTaken = false;
    let targetBranchPc = (memActual.pc + 4) | 0;
    let finAlcanzado = false;

    if (!memActual.esBurbuja) {
      registrarGantt(memActual, cicloNum, 'MEM');
      busesActivos.add('ex_mem_out');

      let datoWB = memActual.aluRes;
      if (memActual.dec.opcode === 0x03) {
        // lw
        busesActivos.add('dmem_read');
        datoWB = memLeerRV(mem, memActual.aluRes, memActual.dec.funct3);
      } else if (memActual.dec.opcode === 0x23) {
        // sw
        busesActivos.add('dmem_write');
        memEscribirRV(mem, memActual.aluRes, memActual.dec.funct3, memActual.val2 | 0);
      } else if (memActual.ctrl.pc_sel === 'jal' || memActual.ctrl.pc_sel === 'jalr') {
        datoWB = (memActual.pc + 4) | 0;
      }

      // Evaluación de salto condicional en MEM
      const lsbCond = memActual.aluRes & 1;
      const condCumplida = memActual.ctrl.branch === 1
        ? (memActual.ctrl.br_neg === 1 ? (lsbCond === 0) : (lsbCond === 1))
        : false;

      if (memActual.ctrl.pc_sel === 'jal') {
        branchTaken = true;
        targetBranchPc = (memActual.pc + memActual.dec.immJ) | 0;
      } else if (memActual.ctrl.pc_sel === 'jalr') {
        branchTaken = true;
        targetBranchPc = ((memActual.val1 + memActual.dec.immI) & ~1) | 0;
      } else if (memActual.ctrl.branch === 1 && condCumplida) {
        if (memActual.dec.immB === 0) {
          finAlcanzado = true;
        } else {
          branchTaken = true;
          targetBranchPc = (memActual.pc + memActual.dec.immB) | 0;
        }
      }

      nextMemWb = {
        ...memActual,
        datoWB: datoWB | 0
      };
    }

    // --- 3. EX (Execute + Forwarding) ---
    const exActual = idEx;
    let nextExMem = crearBurbuja(exActual.pc);
    let fwdA = 'NONE';
    let fwdB = 'NONE';

    if (!exActual.esBurbuja) {
      registrarGantt(exActual, cicloNum, 'EX');
      busesActivos.add('alu_exec');

      let opA = exActual.val1 | 0;
      let opBReg = exActual.val2 | 0;

      // Forwarding desde EX/MEM (prioridad más reciente)
      const exMemEscribe = !memActual.esBurbuja && memActual.ctrl.wer === 1 && memActual.dec.rd !== 0;
      const exMemEsLoad = !memActual.esBurbuja && memActual.dec.opcode === 0x03;

      // Forwarding desde MEM/WB
      const memWbEscribe = !wbActual.esBurbuja && wbActual.ctrl.wer === 1 && wbActual.dec.rd !== 0;

      if (exMemEscribe && !exMemEsLoad && memActual.dec.rd === exActual.dec.rs1) {
        opA = memActual.aluRes | 0;
        fwdA = 'EX/MEM';
        busesActivos.add('fwd_ex_a');
      } else if (memWbEscribe && wbActual.dec.rd === exActual.dec.rs1) {
        opA = wbActual.datoWB | 0;
        fwdA = 'MEM/WB';
        busesActivos.add('fwd_wb_a');
      }

      if (exMemEscribe && !exMemEsLoad && memActual.dec.rd === exActual.dec.rs2) {
        opBReg = memActual.aluRes | 0;
        fwdB = 'EX/MEM';
        busesActivos.add('fwd_ex_b');
      } else if (memWbEscribe && wbActual.dec.rd === exActual.dec.rs2) {
        opBReg = wbActual.datoWB | 0;
        fwdB = 'MEM/WB';
        busesActivos.add('fwd_wb_b');
      }

      let inmediato = exActual.dec.immI;
      if (exActual.dec.opcode === 0x23) inmediato = exActual.dec.immS;
      else if (exActual.dec.opcode === 0x37 || exActual.dec.opcode === 0x17) inmediato = exActual.dec.immU;

      let aluInA = opA;
      let aluInB = exActual.ctrl.alu_src === 1 ? inmediato : opBReg;
      if (exActual.dec.opcode === 0x37) {
        aluInA = 0;
        aluInB = exActual.dec.immU;
      } else if (exActual.dec.opcode === 0x17) {
        aluInA = exActual.pc | 0;
        aluInB = exActual.dec.immU;
      }

      const aluRes = ejecutarALU(exActual.ctrl.alu_nombre, aluInA, aluInB) | 0;

      nextExMem = {
        ...exActual,
        val1: opA,
        val2: opBReg,
        aluInA,
        aluInB,
        aluRes,
        fwdA,
        fwdB
      };
    }

    // --- 4. Detección de Load-Use Stall entre ID/EX y IF/ID ---
    const idActual = ifId;
    let loadUseStall = false;

    if (!exActual.esBurbuja && exActual.dec.opcode === 0x03 && exActual.dec.rd !== 0 && !idActual.esBurbuja) {
      const loadRd = exActual.dec.rd;
      const usaRs1 = idActual.dec.rs1 === loadRd;
      const usaRs2 = (idActual.dec.opcode === 0x33 || idActual.dec.opcode === 0x23 || idActual.dec.opcode === 0x63) &&
                     (idActual.dec.rs2 === loadRd);
      if (usaRs1 || usaRs2) {
        loadUseStall = true;
      }
    }

    let nextIdEx = crearBurbuja(idActual.pc);
    if (!idActual.esBurbuja) {
      if (loadUseStall) {
        registrarGantt(idActual, cicloNum, 'STALL');
        stalls++;
        busesActivos.add('hazard_stall');
        nextIdEx = crearBurbuja(idActual.pc);
      } else {
        registrarGantt(idActual, cicloNum, 'ID');
        busesActivos.add('rf_read');
        nextIdEx = {
          ...idActual,
          val1: x[idActual.dec.rs1] | 0,
          val2: x[idActual.dec.rs2] | 0
        };
      }
    }

    // --- 5. IF (Instruction Fetch) ---
    let nextIfId = crearBurbuja(pc);
    let pcActualCiclo = pc;
    if (loadUseStall) nextIfId = idActual;   // stall: la instrucción de ID se queda en IF/ID (PCWrite = 0, IF/ID.write = 0)

    if (!loadUseStall && !finAlcanzado && pc >= 0 && (pc >> 2) < words.length) {
      const w = words[pc >> 2] >>> 0;
      const dec = decodificarInstruccionRV(w);
      const ctrl = unidadDeControlRV(dec);
      const instObj = {
        idInst: ++seqInst,
        pc,
        word: w,
        instrHex: '0x' + w.toString(16).padStart(8, '0'),
        mnem: ctrl.mnem,
        dec,
        ctrl,
        val1: 0,
        val2: 0,
        aluInA: 0,
        aluInB: 0,
        aluRes: 0,
        saltoTomado: false,
        nextPc: (pc + 4) | 0,
        datoLeido: 0,
        datoWB: 0,
        fwdA: 'NONE',
        fwdB: 'NONE',
        esBurbuja: false,
        esFin: false
      };
      registrarGantt(instObj, cicloNum, 'IF');
      busesActivos.add('imem_fetch');
      nextIfId = instObj;
      pc = (pc + 4) | 0;
    }

    // --- Parada (salto a sí mismo tomado): se descartan las instrucciones más jóvenes y se deja de buscar ---
    if (finAlcanzado) {
      for (const o of [nextIfId, nextIdEx, nextExMem]) {
        if (!o.esBurbuja) { registrarGantt(o, cicloNum, 'FLUSH'); flushes++; }
      }
      nextExMem = crearBurbuja(memActual.pc);
      nextIdEx = crearBurbuja(memActual.pc);
      nextIfId = crearBurbuja(memActual.pc);
      pc = words.length * 4;
    }

    // --- Aplicación de Branch Flush si hubo salto tomado en MEM ---
    if (branchTaken) {
      if (!nextIfId.esBurbuja) {
        registrarGantt(nextIfId, cicloNum, 'FLUSH');
        flushes++;
      }
      if (!nextIdEx.esBurbuja) {
        registrarGantt(nextIdEx, cicloNum, 'FLUSH');
        flushes++;
      }
      if (!nextExMem.esBurbuja) {   // la instrucción que estaba en EX también es de la ruta equivocada
        registrarGantt(nextExMem, cicloNum, 'FLUSH');
        flushes++;
      }
      nextExMem = crearBurbuja(targetBranchPc);
      busesActivos.add('branch_flush');
      nextIfId = crearBurbuja(targetBranchPc);
      nextIdEx = crearBurbuja(targetBranchPc);
      pc = targetBranchPc;
    }

    ciclos.push({
      ciclo: cicloNum,
      pc: pcActualCiclo,
      nextPc: pc,
      stall: loadUseStall,
      flush: branchTaken,
      finDetectado: finAlcanzado,
      busesActivos: Array.from(busesActivos),
      etapas: {
        IF: nextIfId,
        ID: nextIdEx,
        EX: nextExMem,
        MEM: nextMemWb,
        WB: wbActual
      },
      xSnapshot: x.slice(),
      memSnapshot: mem.slice(0, 64)
    });

    memWb = nextMemWb;
    exMem = nextExMem;
    idEx = nextIdEx;
    ifId = nextIfId;

    if (finAlcanzado && exMem.esBurbuja && idEx.esBurbuja && ifId.esBurbuja) {
      break;
    }
  }

  const cpi = instCompletadas > 0 ? +(cicloNum / instCompletadas).toFixed(2) : 0;
  return {
    ciclos,
    ganttFilas,
    totalCiclos: cicloNum,
    instCompletadas,
    cpi,
    stalls,
    flushes,
    x,
    mem
  };
}