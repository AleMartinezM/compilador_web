// ===== ARM32 (ARMv7 / ARM clásico de 32 bits) =====
// Incluye: (1) traductor RISC-V -> ARM32, (2) ensamblador ARM32 (32 bits),
// (3) desensamblador ARM32 (32 bits -> texto), (4) ejecutor ARM32 y
// (5) comparador de estado contra RISC-V.
//
// Modelo de memoria: programa y datos (512 palabras de 32 bits = 2048 bytes).
// Registros r0..r15:
//   r0          -> constante 0 (equivalente a x0)
//   r1..r11     -> variables RISC-V (x5..x15)
//   r12 (ip)    -> registro temporal/scratch del traductor y ensamblador
//   r13..r15    -> sp, lr, pc (r14 también se usa si hay más de 11 variables)

const ARM_REG_ALIAS = {
  r0: 0, r1: 1, r2: 2, r3: 3, r4: 4, r5: 5, r6: 6, r7: 7,
  r8: 8, r9: 9, r10: 10, r11: 11, r12: 12, r13: 13, r14: 14, r15: 15,
  a1: 0, a2: 1, a3: 2, a4: 3,
  v1: 4, v2: 5, v3: 6, v4: 7, v5: 8, v6: 9, v7: 10, v8: 11,
  ip: 12, sp: 13, lr: 14, pc: 15
};

// Mapeo de registros RISC-V a ARM32 (ya sin colisiones):
//   x0 -> r0 (cero) · x1 (ra) -> r14 (lr) · x2 (sp) -> r13 (sp) · x5..x15 -> r1..r11 · x28 -> r12 (temporal del traductor)
// El resto de los registros RISC-V (x3, x4, x16..x27, x29..x31) NO tienen registro propio:
// asignarRegistrosARM() los reasigna a x5..x15 o los deriva a memoria (derrame) antes de traducir.
const MAPA_RV_ARM = (() => {
  const m = new Array(32).fill(undefined);
  m[0] = 0;
  m[1] = 14;
  m[2] = 13;
  for (let i = 0; i <= 10; i++) m[5 + i] = 1 + i; // x5..x15 -> r1..r11
  m[28] = 12;
  return m;
})();

const nombreARM = n => 'r' + n;

function parseRegARM(x, cual = 'registro') {
  if (x === undefined || x === null || String(x).trim() === '') {
    throw new Error(`Falta ${cual} ARM`);
  }
  const s = String(x).trim().toLowerCase();
  if (s in ARM_REG_ALIAS) return ARM_REG_ALIAS[s];
  throw new Error(`Registro ARM inválido (${cual}): ` + x);
}

function parseIntARM(x, que = 'Inmediato') {
  if (x === undefined || x === null || String(x).trim() === '') {
    throw new Error(`${que} vacío`);
  }
  const s = String(x).trim().replace(/^#/, '');
  const n = /^0x[0-9a-f]+$/i.test(s) ? parseInt(s, 16) : Number(s);
  if (!Number.isInteger(n)) throw new Error(`${que} no válido: ` + x);
  return n;
}

// Codifica un inmediato de 32 bits en formato ARM (imm8 de 8 bits + rot de 4 bits, rot*2 bits)
function codificarImmARM(val32) {
  const u = val32 >>> 0;
  for (let rot = 0; rot < 16; rot++) {
    const shift = rot * 2;
    const rotated = (((u << shift) | (u >>> ((32 - shift) & 31))) >>> 0);
    if (rotated <= 0xFF) return { rot, imm8: rotated };
  }
  return null;
}

function decodificarImmARM(rot, imm8) {
  const shift = (rot * 2) & 31;
  if (shift === 0) return imm8 >>> 0;
  return ((((imm8 >>> shift) | (imm8 << ((32 - shift) & 31)))) >>> 0);
}

const COND_ARM = {
  eq: 0x0, ne: 0x1, cs: 0x2, hs: 0x2, cc: 0x3, lo: 0x3,
  mi: 0x4, pl: 0x5, vs: 0x6, vc: 0x7, hi: 0x8, ls: 0x9,
  ge: 0xa, lt: 0xb, gt: 0xc, le: 0xd, al: 0xe
};

const COND_NOMBRE = {
  0x0: 'eq', 0x1: 'ne', 0x2: 'hs', 0x3: 'lo',
  0x4: 'mi', 0x5: 'pl', 0x6: 'vs', 0x7: 'vc',
  0x8: 'hi', 0x9: 'ls', 0xa: 'ge', 0xb: 'lt',
  0xc: 'gt', 0xd: 'le', 0xe: null
};

const DP_OP = {
  and: 0x0, eor: 0x1, sub: 0x2, rsb: 0x3, add: 0x4,
  tst: 0x8, teq: 0x9, cmp: 0xa, cmn: 0xb, orr: 0xc,
  mov: 0xd, bic: 0xe, mvn: 0xf
};

const DP_NOMBRE = {
  0x0: 'and', 0x1: 'eor', 0x2: 'sub', 0x3: 'rsb', 0x4: 'add',
  0x8: 'tst', 0x9: 'teq', 0xa: 'cmp', 0xb: 'cmn', 0xc: 'orr',
  0xd: 'mov', 0xe: 'bic', 0xf: 'mvn'
};

// ===== 1) TRADUCTOR RISC-V -> ARM32 (texto -> texto) =====
// Equivalencias de cargas/almacenamientos RISC-V -> ARM32
const RV_A_ARM_MEM = { lw: 'ldr', sw: 'str', lb: 'ldrsb', lbu: 'ldrb', lh: 'ldrsh', lhu: 'ldrh', sb: 'strb', sh: 'strh' };
// Transferencias con formato extendido (media palabra / byte con signo): [S, H, L]
const ARM_MEM_EXT = { ldrh: [0, 1, 1], strh: [0, 1, 0], ldrsb: [1, 0, 1], ldrsh: [1, 1, 1] };
const ARM_MEM_STD = { ldr: [0, 1], str: [0, 0], ldrb: [1, 1], strb: [1, 0] };   // [B, L]

// ===== ASIGNACIÓN DE REGISTROS PARA ARM32 (reasignación + derrame a memoria) =====
// ARM32 solo ofrece r1..r11 para variables (11 registros); el compilador puede usar hasta 27 registros RISC-V.
// Antes de traducir, este paso reescribe el programa RISC-V:
//   · hasta 11 registros distintos  -> se renombran a x5..x15 (sin colisiones);
//   · más de 11                    -> los 9 más usados (ponderando bucles) quedan en x5..x13 y el resto se
//                                     "derrama" a memoria: antes de cada instrucción se cargan con lw en los
//                                     temporales x14/x15 (r10/r11) y el resultado se guarda con sw.
// x0 (cero), x1 (ra -> lr) y x2 (sp) tienen registro fijo. x28 (r12) queda reservado al traductor.
const ARM_SPILL_BASE = 1920;   // área de derrame: 32 palabras (1920..2047) al final de la memoria de datos

function camposRegistrosRV(op, a) {
  if (['add', 'sub', 'and', 'or', 'xor', 'slt', 'sltu', 'sll', 'srl', 'sra'].includes(op)) return [[0, 'W'], [1, 'R'], [2, 'R']];
  if (['addi', 'andi', 'ori', 'xori', 'slti', 'sltiu', 'sltui', 'slli', 'srli', 'srai'].includes(op)) return [[0, 'W'], [1, 'R']];
  if (['lb', 'lh', 'lw', 'lbu', 'lhu'].includes(op)) return [[0, 'W'], [2, 'R']];
  if (['sb', 'sh', 'sw'].includes(op)) return [[0, 'R'], [2, 'R']];
  if (['beq', 'bne', 'blt', 'bge', 'bltu', 'bgeu'].includes(op)) return [[0, 'R'], [1, 'R']];
  if (op === 'lui') return [[0, 'W']];
  if (op === 'jal') return [[0, 'W']];
  if (op === 'jalr') return /^x\d+$/.test(a[1]) ? [[0, 'W'], [1, 'R']] : [[0, 'W'], [2, 'R']];
  throw new Error(op === 'auipc' ? 'Traductor ARM32: auipc suma el PC de RISC-V y no tiene equivalente en ARM (el PC cambia al traducir)' : 'Traductor ARM32: instrucción RISC-V no soportada: ' + op);
}

function asignarRegistrosARM(asmRV, { dataEnd = 0 } = {}) {
  const lineas = String(asmRV || '').split('\n').map(l => l.split('#')[0].trim()).filter(Boolean);
  const items = [];                       // { et } | { op, a, campos }
  const etiqueta = {}, insts = [];
  for (const l of lineas) {
    if (l.endsWith(':')) { etiqueta[l.slice(0, -1)] = insts.length; items.push({ et: l }); continue; }
    const [op, ...a] = l.split(/[\s,()]+/).filter(Boolean);
    const it = { op, a, campos: camposRegistrosRV(op, a), idx: insts.length };
    for (const [p] of it.campos) {
      const m = /^x(\d+)$/.exec(a[p]);
      if (!m || +m[1] > 31) throw new Error('Registro RISC-V inválido: ' + a[p]);
    }
    insts.push(it); items.push(it);
  }
  // peso de cada instrucción: 8^profundidad de bucle (bucle = salto hacia atrás)
  const prof = new Array(insts.length).fill(0);
  insts.forEach((it, i) => {
    const t = ['beq', 'bne', 'blt', 'bge', 'bltu', 'bgeu'].includes(it.op) ? it.a[2] : (it.op === 'jal' ? it.a[1] : null);
    if (t !== null && t in etiqueta && etiqueta[t] <= i) for (let k = etiqueta[t]; k <= i; k++) prof[k]++;
  });
  const peso = {};
  insts.forEach((it, i) => it.campos.forEach(([p]) => {
    const n = +it.a[p].slice(1);
    if (n > 2) peso[n] = (peso[n] || 0) + Math.pow(8, Math.min(prof[i], 4));
  }));
  const usados = Object.keys(peso).map(Number).sort((p, q) => peso[q] - peso[p] || p - q);
  const derrame = usados.length > 11;
  const nFis = derrame ? 9 : 11;
  const mapa = { 0: { x: 'x0', arm: 0 }, 1: { x: 'x1', arm: 14 }, 2: { x: 'x2', arm: 13 } };
  usados.forEach((n, i) => {
    mapa[n] = i < nFis ? { x: 'x' + (5 + i), arm: 1 + i } : { slot: ARM_SPILL_BASE + 4 * n };
  });
  if (derrame && dataEnd > ARM_SPILL_BASE)
    throw new Error(`ARM32: el programa usa ${usados.length} registros (derrame a memoria) pero los datos estáticos (${dataEnd} bytes) invaden el área de derrame (desde ${ARM_SPILL_BASE})`);

  const out = [], emit = s => out.push('    ' + s);
  for (const it of items) {
    if (it.et) { out.push(it.et); continue; }
    const a = it.a.slice(), scr = ['x14', 'x15'], asignado = {};
    let nscr = 0, escritura = null;
    for (const [p, rol] of it.campos) {          // 1.º: lecturas (cargar los registros derramados que se leen)
      const n = +a[p].slice(1), m = mapa[n];
      if (m.x) { a[p] = m.x; continue; }
      if (rol === 'R' && !(n in asignado)) {
        if (nscr >= 2) throw new Error('ARM32: demasiados registros derramados en una instrucción');
        asignado[n] = scr[nscr++];
        emit(`lw ${asignado[n]}, ${m.slot}(x0)`);
      }
    }
    for (const [p, rol] of it.campos) {
      const n = +it.a[p].slice(1), m = mapa[n];
      if (m.x) continue;
      if (rol === 'W') {
        if (it.op === 'jal' || it.op === 'jalr') throw new Error('ARM32: el registro de enlace de jal/jalr no puede derramarse');
        if (asignado[n] === null || asignado[n] === undefined) asignado[n] = 'x14';
        escritura = { reg: asignado[n], slot: m.slot };
      }
      a[p] = asignado[n];
    }
    // reconstruir el texto de la instrucción
    const op = it.op;
    let txt;
    if (['lb', 'lh', 'lw', 'lbu', 'lhu', 'sb', 'sh', 'sw'].includes(op)) txt = `${op} ${a[0]}, ${a[1]}(${a[2]})`;
    else txt = `${op} ${a.join(', ')}`;
    emit(txt);
    if (escritura) emit(`sw ${escritura.reg}, ${escritura.slot}(x0)`);
  }
  return { asm: out.join('\n'), mapa, derrame, nRegs: usados.length };
}

// Lee el valor final de un registro RISC-V (n) en el estado de ARM, según el mapa de asignarRegistrosARM
function valorRegARM(mapa, n, arm) {
  const m = mapa && mapa[n];
  if (m === undefined) return undefined;
  if (m.slot !== undefined) return arm.mem[m.slot >> 2];
  return arm.r[m.arm];
}

function riscvAARMDetallado(asmRV, opts = {}) {
  const baja = asignarRegistrosARM(asmRV, opts);
  return { asm: riscvAARMBase(baja.asm), mapa: baja.mapa, derrame: baja.derrame, nRegs: baja.nRegs, asmRV: baja.asm };
}
function riscvAARM(asmRV, opts = {}) { return riscvAARMDetallado(asmRV, opts).asm; }

function riscvAARMBase(asmRV) {
  const lines = String(asmRV || '')
    .split('\n')
    .map(l => l.split('#')[0].trim())
    .filter(Boolean);
  const out = [];
  const emit = s => out.push('    ' + s);

  const rg = x => {
    const m = /^x(\d+)$/.exec(String(x || '').trim());
    const n = m ? +m[1] : -1;
    if (!(n >= 0 && n < 32)) throw new Error('Registro RISC-V inválido: ' + x);
    if (MAPA_RV_ARM[n] === undefined) throw new Error(`Registro ${x} sin mapeo en ARM32`);
    return nombreARM(MAPA_RV_ARM[n]);
  };

  const imm12 = v => {
    const n = Number(v);
    if (!Number.isInteger(n) || n < -2048 || n > 2047) {
      throw new Error('Inmediato RISC-V fuera de 12 bits: ' + v);
    }
    return n;
  };

  function cargarConstante(regDst, valor) {
    const v = valor | 0;
    const enc = codificarImmARM(v);
    if (enc) {
      emit(`mov ${regDst}, #${v}`);
      return;
    }
    // Negativos pequeños (-1, -2, ...): mvn rd, #~v
    const nv = ~v;
    if (codificarImmARM(nv)) {
      emit(`mvn ${regDst}, #${nv}`);
      return;
    }
    // General: un mov y hasta tres orr, un byte (rotado) por instrucción; todos son inmediatos válidos de ARM
    const u = v >>> 0;
    let primero = true;
    for (let sh = 24; sh >= 0; sh -= 8) {
      const byte = (u >>> sh) & 0xFF;
      if (!byte) continue;
      const parte = (byte << sh) >>> 0;
      emit(primero ? `mov ${regDst}, #${parte}` : `orr ${regDst}, ${regDst}, #${parte}`);
      primero = false;
    }
  }

  function operarConImm(opArm, rd, rn, val) {
    if (opArm === 'add' && val < 0 && codificarImmARM(-val)) {   // add con negativo -> sub con positivo
      emit(`sub ${rd}, ${rn}, #${-val}`);
      return;
    }
    const enc = codificarImmARM(val);
    if (enc) {
      emit(`${opArm} ${rd}, ${rn}, #${val}`);
    } else {
      cargarConstante('r12', val);
      emit(`${opArm} ${rd}, ${rn}, r12`);
    }
  }

  function accesoMemoria(opMem, rt, baseReg, offset) {
    const off = imm12(offset);
    // ldrh/strh/ldrsb/ldrsh usan el formato extendido de ARM (offset de 8 bits); ldr/str/ldrb/strb usan 12 bits
    const lim = ['ldrh', 'strh', 'ldrsb', 'ldrsh'].includes(opMem) ? 255 : 4095;
    if (Math.abs(off) <= lim) {
      emit(`${opMem} ${rt}, [${baseReg}, #${off}]`);
    } else {
      cargarConstante('r12', off);
      emit(`add r12, ${baseReg}, r12`);
      emit(`${opMem} ${rt}, [r12, #0]`);
    }
  }

  for (const l of lines) {
    if (l.endsWith(':')) {
      out.push(l);
      continue;
    }
    const parts = l.split(/[\s,()]+/).filter(Boolean);
    const op = parts[0];
    const a = parts.slice(1);
    if (!op) continue;

    if (op === 'add' || op === 'sub' || op === 'and' || op === 'or' || op === 'xor' ||
        op === 'slt' || op === 'sltu' || op === 'sll' || op === 'srl' || op === 'sra') {
      if (a.length < 3) throw new Error(`Faltan operandos en '${op}': ${l}`);
      const rd = rg(a[0]), rn = rg(a[1]), rm = rg(a[2]);
      if (op === 'add') emit(`add ${rd}, ${rn}, ${rm}`);
      else if (op === 'sub') emit(`sub ${rd}, ${rn}, ${rm}`);
      else if (op === 'and') emit(`and ${rd}, ${rn}, ${rm}`);
      else if (op === 'or') emit(`orr ${rd}, ${rn}, ${rm}`);
      else if (op === 'xor') emit(`eor ${rd}, ${rn}, ${rm}`);
      else if (op === 'sll') emit(`mov ${rd}, ${rn}, lsl ${rm}`);
      else if (op === 'srl') emit(`mov ${rd}, ${rn}, lsr ${rm}`);
      else if (op === 'sra') emit(`mov ${rd}, ${rn}, asr ${rm}`);
      else if (op === 'slt') {
        emit(`cmp ${rn}, ${rm}`);
        emit(`movlt ${rd}, #1`);
        emit(`movge ${rd}, #0`);
      } else if (op === 'sltu') {
        emit(`cmp ${rn}, ${rm}`);
        emit(`movlo ${rd}, #1`);
        emit(`movhs ${rd}, #0`);
      }
    } else if (op === 'addi' || op === 'andi' || op === 'ori' || op === 'xori' ||
               op === 'slti' || op === 'sltiu' || op === 'sltui') {
      if (a.length < 3) throw new Error(`Faltan operandos en '${op}': ${l}`);
      const rd = rg(a[0]), rn = rg(a[1]), v = imm12(a[2]);
      if (op === 'addi') operarConImm('add', rd, rn, v);
      else if (op === 'andi') operarConImm('and', rd, rn, v);
      else if (op === 'ori') operarConImm('orr', rd, rn, v);
      else if (op === 'xori') operarConImm('eor', rd, rn, v);
      else {
        const enc = codificarImmARM(v);
        if (enc) emit(`cmp ${rn}, #${v}`);
        else {
          cargarConstante('r12', v);
          emit(`cmp ${rn}, r12`);
        }
        if (op === 'slti') {
          emit(`movlt ${rd}, #1`);
          emit(`movge ${rd}, #0`);
        } else {
          emit(`movlo ${rd}, #1`);
          emit(`movhs ${rd}, #0`);
        }
      }
    } else if (op === 'slli' || op === 'srli' || op === 'srai') {
      if (a.length < 3) throw new Error(`Faltan operandos en '${op}': ${l}`);
      const rd = rg(a[0]), rn = rg(a[1]), sh = parseIntARM(a[2], 'Shift') & 31;
      const modo = op === 'slli' ? 'lsl' : (op === 'srli' ? 'lsr' : 'asr');
      emit(`mov ${rd}, ${rn}, ${modo} #${sh}`);
    } else if (op in RV_A_ARM_MEM) {
      if (a.length < 3) throw new Error(`Faltan operandos en '${op}': ${l}`);
      accesoMemoria(RV_A_ARM_MEM[op], rg(a[0]), rg(a[2]), a[1]);
    } else if (op === 'lui') {
      if (a.length < 2) throw new Error(`Faltan operandos en 'lui': ${l}`);
      const u20 = parseIntARM(a[1], 'Inmediato lui') >>> 0;
      cargarConstante(rg(a[0]), (u20 << 12) | 0);
    } else if (op === 'beq' && a[0] === 'x0' && a[1] === 'x0') {
      if (!a[2]) throw new Error(`Falta etiqueta en salto: ${l}`);
      emit(`b ${a[2]}`);
    } else if (op === 'beq' || op === 'bne' || op === 'blt' || op === 'bge' || op === 'bltu' || op === 'bgeu') {
      if (a.length < 3) throw new Error(`Faltan operandos en '${op}': ${l}`);
      const condArm = { beq: 'beq', bne: 'bne', blt: 'blt', bge: 'bge', bltu: 'blo', bgeu: 'bhs' }[op];
      emit(`cmp ${rg(a[0])}, ${rg(a[1])}`);
      emit(`${condArm} ${a[2]}`);
    } else if (op === 'jal') {      // jal x1, L -> bl L (lr) · jal x0, L -> b L
      if (a.length < 2) throw new Error(`Faltan operandos en 'jal': ${l}`);
      if (a[0] === 'x1') emit(`bl ${a[1]}`);
      else if (a[0] === 'x0') emit(`b ${a[1]}`);
      else throw new Error('Traductor ARM32: jal solo se traduce con rd = x0 o x1 (ra)');
    } else if (op === 'jalr') {     // jalr x0, 0(rs1) -> bx rs1
      const rs = /^x\d+$/.test(a[1]) ? a[1] : a[2], im = /^x\d+$/.test(a[1]) ? a[2] : a[1];
      if (a[0] === 'x0' && Number(im) === 0) emit(`bx ${rg(rs)}`);
      else throw new Error('Traductor ARM32: jalr solo se traduce como retorno (jalr x0, 0(rs1))');
    } else {
      throw new Error(op === 'auipc' ? 'Traductor ARM32: auipc suma el PC de RISC-V y no tiene equivalente en ARM (el PC cambia al traducir)' : 'Traductor ARM32: instrucción RISC-V no soportada: ' + op);
    }
  }
  return out.join('\n');
}

// ===== 2) ENSAMBLADOR ARM32 (texto -> palabras de 32 bits) =====
function ensamblarARM(asm) {
  const labels = {};
  const insts = [];

  String(asm || '').split('\n').forEach((raw, idx) => {
    let l = raw.split(/[@;]|\/\//)[0].trim();
    if (l.startsWith('//')) l = '';
    const m = /^([A-Za-z_.$][\w.$]*):\s*(.*)$/.exec(l);
    if (m) {
      if (m[1] in labels) throw new Error(`Línea ${idx + 1}: etiqueta repetida '${m[1]}'`);
      labels[m[1]] = insts.length * 4;
      l = m[2];
    }
    if (!l || l.startsWith('.')) return;
    const tokens = l.replace(/[\[\],#]+/g, ' ').trim().split(/\s+/).filter(Boolean);
    insts.push({ op: tokens[0].toLowerCase(), args: tokens.slice(1), line: idx + 1 });
  });

  function separarCondicion(mnem) {
    for (const code of Object.keys(COND_ARM).sort((a, b) => b.length - a.length)) {
      if (mnem.endsWith(code) && mnem.length > code.length) {
        const base = mnem.slice(0, -code.length);
        if (base in DP_OP || base === 'b' || base === 'bl' || base === 'bx' || base in ARM_MEM_STD || base in ARM_MEM_EXT) {
          return { base, cond: COND_ARM[code] };
        }
      }
    }
    return { base: mnem, cond: COND_ARM.al };
  }

  return insts.map((ins, i) => {
    const pc = i * 4;
    const { base, cond } = separarCondicion(ins.op);
    const a = ins.args;

    try {
      if (base === 'nop') {
        return ((COND_ARM.al << 28) | (0x0D << 21) | 0) >>> 0;
      }

      if (base === 'b' || base === 'bl') {
        if (!a[0]) throw new Error('Falta etiqueta o destino en salto');
        const target = a[0] in labels ? labels[a[0]] : parseIntARM(a[0], 'Destino');
        const relWords = ((target - (pc + 8)) >> 2);
        if (relWords < -8388608 || relWords > 8388607) throw new Error('Salto ARM fuera de rango de 24 bits');
        return ((cond << 28) | (0x5 << 25) | ((base === 'bl' ? 1 : 0) << 24) | (relWords & 0xFFFFFF)) >>> 0;
      }
      if (base === 'bx') {   // bx Rm: cond 0001 0010 1111 1111 1111 0001 Rm
        return ((cond << 28) | 0x012FFF10 | parseRegARM(a[0], 'registro')) >>> 0;
      }

      if (base in ARM_MEM_STD) {
        if (a.length < 2) throw new Error(`Faltan operandos en '${ins.op}'`);
        const [bByte, isLoad] = ARM_MEM_STD[base];
        const rt = parseRegARM(a[0], 'destino');
        const rn = parseRegARM(a[1], 'base');
        const off = a.length >= 3 ? parseIntARM(a[2], 'Offset') : 0;
        if (off < -4095 || off > 4095) throw new Error('Offset LDR/STR fuera de [-4095, 4095]: ' + off);
        const uBit = off >= 0 ? 1 : 0;
        const mag = Math.abs(off) & 0xFFF;
        return ((cond << 28) | (1 << 26) | (1 << 24) | (uBit << 23) | (bByte << 22) | (isLoad << 20) | (rn << 16) | (rt << 12) | mag) >>> 0;
      }

      if (base in ARM_MEM_EXT) {   // ldrh / strh / ldrsb / ldrsh: cond 000 P U 1 W L Rn Rt imm4H 1 S H 1 imm4L
        if (a.length < 2) throw new Error(`Faltan operandos en '${ins.op}'`);
        const [sBit, hBit, isLoad] = ARM_MEM_EXT[base];
        const rt = parseRegARM(a[0], 'destino');
        const rn = parseRegARM(a[1], 'base');
        const off = a.length >= 3 ? parseIntARM(a[2], 'Offset') : 0;
        if (off < -255 || off > 255) throw new Error(`Offset ${base.toUpperCase()} fuera de [-255, 255]: ` + off);
        const uBit = off >= 0 ? 1 : 0, mag = Math.abs(off);
        return ((cond << 28) | (1 << 24) | (uBit << 23) | (1 << 22) | (isLoad << 20) | (rn << 16) | (rt << 12) |
                ((mag >> 4) << 8) | (1 << 7) | (sBit << 6) | (hBit << 5) | (1 << 4) | (mag & 15)) >>> 0;
      }

      if (base in DP_OP) {
        const opcode = DP_OP[base];
        const isTest = base === 'cmp' || base === 'cmn' || base === 'tst' || base === 'teq';
        const isUnary = base === 'mov' || base === 'mvn';
        const minArgs = isTest ? 2 : (isUnary ? 2 : 3);
        if (a.length < minArgs) {
          throw new Error(`Faltan operandos en '${ins.op}'`);
        }

        const sBit = isTest ? 1 : 0;
        let rd = 0, rn = 0, idxOp = 0;

        if (isTest) {
          rn = parseRegARM(a[0], 'fuente 1');
          rd = 0;
          idxOp = 1;
        } else if (isUnary) {
          rd = parseRegARM(a[0], 'destino');
          rn = 0;
          idxOp = 1;
        } else {
          rd = parseRegARM(a[0], 'destino');
          rn = parseRegARM(a[1], 'fuente 1');
          idxOp = 2;
        }

        const op1 = a[idxOp];
        const isImm = /^[+-]?\d+$/.test(op1) || /^0x[0-9a-f]+$/i.test(op1);

        if (isImm) {
          const val = parseIntARM(op1, 'Inmediato');
          const enc = codificarImmARM(val);
          if (!enc) throw new Error(`Inmediato ${val} no codificable en 8 bits rotados de ARM32`);
          return ((cond << 28) | (1 << 25) | (opcode << 21) | (sBit << 20) | (rn << 16) | (rd << 12) | (enc.rot << 8) | enc.imm8) >>> 0;
        } else {
          const rm = parseRegARM(op1, 'fuente 2');
          let shiftField = 0;
          if (a.length >= idxOp + 2) {
            const shiftType = a[idxOp + 1].toLowerCase();
            const typeCode = { lsl: 0, lsr: 1, asr: 2, ror: 3 }[shiftType];
            if (typeCode === undefined) throw new Error('Tipo de desplazamiento no válido: ' + shiftType);
            if (a.length >= idxOp + 3) {
              const tokSh = a[idxOp + 2];
              if (/^[+-]?\d+$/.test(tokSh) || /^0x[0-9a-f]+$/i.test(tokSh)) {
                const shVal = parseIntARM(tokSh, 'Desplazamiento');
                if (shVal < 0 || shVal > 31) throw new Error('Desplazamiento fuera de [0, 31]: ' + shVal);
                shiftField = ((shVal << 7) | (typeCode << 5)) >>> 0;
              } else {
                // Desplazamiento por registro: Rs en bits [11:8], bit 4 = 1, bits [6:5] = tipo
                const rs = parseRegARM(tokSh, 'registro de desplazamiento');
                shiftField = ((rs << 8) | (typeCode << 5) | (1 << 4)) >>> 0;
              }
            }
          }
          return ((cond << 28) | (opcode << 21) | (sBit << 20) | (rn << 16) | (rd << 12) | shiftField | rm) >>> 0;
        }
      }

      throw new Error('Instrucción ARM32 no soportada: ' + ins.op);
    } catch (e) {
      throw new Error(`Línea ${ins.line}: ${e.message}`);
    }
  });
}

// ===== 3) DESENSAMBLADOR ARM32 (palabras de 32 bits -> texto) =====
// ¿Es una transferencia de media palabra / byte con signo (formato extendido)? bits[27:25]=000, bit7=1, bit4=1, S/H != 00
function esTransferenciaExtARM(w) {
  return ((w >>> 25) & 7) === 0 && ((w >>> 7) & 1) === 1 && ((w >>> 4) & 1) === 1 && ((w >>> 5) & 3) !== 0;
}

function desensamblarARM(words) {
  return words.map((raw, idx) => {
    const w = raw >>> 0;
    const pc = idx * 4;
    const condCode = (w >>> 28) & 0xF;
    const cName = COND_NOMBRE[condCode];
    const suf = cName ? cName : '';
    const grp = (w >>> 26) & 0x3;

    let asm = `.word 0x${w.toString(16).padStart(8, '0')}`;

    if (w === 0xE1A00000) {
      asm = 'nop';
    } else if ((w & 0x0FFFFFF0) === 0x012FFF10) {
      asm = `bx${suf} r${w & 15}`;
    } else if (((w >>> 25) & 0x7) === 0x5) {
      const raw24 = w & 0xFFFFFF;
      const relWords = (raw24 << 8) >> 8;
      const target = (pc + 8 + (relWords << 2)) >>> 0;
      asm = `${((w >>> 24) & 1) ? 'bl' : 'b'}${suf} 0x${target.toString(16)}`;
    } else if (grp === 0x1 && ((w >>> 25) & 1) === 0) {
      const isLoad = ((w >>> 20) & 1) === 1;
      const uBit = ((w >>> 23) & 1) === 1;
      const bByte = ((w >>> 22) & 1) === 1;
      const rn = (w >>> 16) & 0xF;
      const rt = (w >>> 12) & 0xF;
      const mag = w & 0xFFF;
      const off = uBit ? mag : -mag;
      asm = `${isLoad ? 'ldr' : 'str'}${bByte ? 'b' : ''}${suf} r${rt}, [r${rn}, #${off}]`;
    } else if (esTransferenciaExtARM(w)) {
      const sBit = (w >>> 6) & 1, hBit = (w >>> 5) & 1, isLoad = (w >>> 20) & 1;
      const mn = isLoad ? (sBit ? (hBit ? 'ldrsh' : 'ldrsb') : 'ldrh') : 'strh';
      const mag = (((w >>> 8) & 0xF) << 4) | (w & 0xF), off = ((w >>> 23) & 1) ? mag : -mag;
      asm = `${mn}${suf} r${(w >>> 12) & 0xF}, [r${(w >>> 16) & 0xF}, #${off}]`;
    } else if (grp === 0x0) {
      const isImm = ((w >>> 25) & 1) === 1;
      const opcode = (w >>> 21) & 0xF;
      const rn = (w >>> 16) & 0xF;
      const rd = (w >>> 12) & 0xF;
      const mn = DP_NOMBRE[opcode];

      if (mn) {
        const isTest = opcode >= 0x8 && opcode <= 0xb;
        const isUnary = opcode === 0xd || opcode === 0xf;
        let op2Str = '';
        if (isImm) {
          const rot = (w >>> 8) & 0xF;
          const imm8 = w & 0xFF;
          const val = decodificarImmARM(rot, imm8) | 0;
          op2Str = `#${val}`;
        } else {
          const rm = w & 0xF;
          const shType = (w >>> 5) & 0x3;
          const shNames = ['lsl', 'lsr', 'asr', 'ror'];
          if (((w >>> 4) & 1) === 1) {
            const rs = (w >>> 8) & 0xF;
            op2Str = `r${rm}, ${shNames[shType]} r${rs}`;
          } else {
            const shVal = (w >>> 7) & 0x1F;
            op2Str = shVal !== 0 ? `r${rm}, ${shNames[shType]} #${shVal}` : `r${rm}`;
          }
        }

        if (isTest) asm = `${mn}${suf} r${rn}, ${op2Str}`;
        else if (isUnary) asm = `${mn}${suf} r${rd}, ${op2Str}`;
        else asm = `${mn}${suf} r${rd}, r${rn}, ${op2Str}`;
      }
    }

    return `0x${pc.toString(16).padStart(4, '0')}: ${asm}`;
  }).join('\n');
}


