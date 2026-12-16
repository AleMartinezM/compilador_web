// Verifica el procesador VHDL generado: lo simula con GHDL (VHDL-2008) y compara registros y memoria
// con el ejecutor RISC-V de referencia. Requiere ghdl instalado.
// Uso: node pruebas/prueba_vhdl.js [cantidad_fuzz] [semilla]
const fs = require('fs'), cp = require('child_process'), os = require('os'), path = require('path');
const src = ['compilador', 'riscv', 'mips', 'arm', 'procesador', 'traductor', 'salida'].map(f => fs.readFileSync(path.join(__dirname, `../js/${f}.js`), 'utf8')).join('\n') + '\n' + fs.readFileSync(__dirname + '/motores.js', 'utf8');
const A = new Function(src + ';return {lex,parse,generarRISCV,ensamblar,ejecutar,generarVHDLProcesador,generarVHDLTestbench}')();

function simularVHDL(words, maxCiclos = 400000) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'vhdl_'));
  fs.writeFileSync(d + '/procesador.vhd', A.generarVHDLProcesador(words));
  fs.writeFileSync(d + '/tb_procesador.vhd', A.generarVHDLTestbench(maxCiclos));
  const run = (args) => cp.spawnSync('ghdl', args, { cwd: d, encoding: 'utf8', maxBuffer: 1 << 28, timeout: 120000 });
  let r = run(['-a', '--std=08', 'procesador.vhd', 'tb_procesador.vhd']);
  if (r.status !== 0) throw new Error('GHDL (analisis): ' + r.stderr.split('\n').slice(0, 4).join(' | '));
  r = run(['--elab-run', '--std=08', 'tb_procesador', '--ieee-asserts=disable']);
  if (r.status !== 0) throw new Error('GHDL (simulacion): ' + (r.stderr || r.stdout).split('\n').slice(0, 4).join(' | '));
  fs.rmSync(d, { recursive: true, force: true });
  const regs = new Array(32).fill(0), mem = {}; let pc = null, fin = null, timeout = false;
  for (const l of r.stdout.split('\n')) {
    const t = l.trim().split(/\s+/);
    if (t[0] === 'TIMEOUT') timeout = true;
    else if (t[0] === 'PC') pc = parseInt(t[1], 16);
    else if (t[0] === 'R') regs[+t[1]] = parseInt(t[2], 16) | 0;
    else if (t[0] === 'M') mem[+t[1]] = parseInt(t[2], 16) | 0;
    else if (t[0] === 'FIN') fin = +t[1];
  }
  return { regs, mem, pc, fin, timeout };
}
function comparar(nombre, asm) {
  const w = A.ensamblar(asm), ref = A.ejecutar(w);
  let v; try { v = simularVHDL(w); } catch (e) { return { ok: false, msg: e.message }; }
  if (v.timeout) return { ok: false, msg: 'la simulacion VHDL no termino (TIMEOUT)' };
  const dif = [];
  for (let i = 1; i < 32; i++) if (v.regs[i] !== (ref.x[i] | 0)) dif.push(`x${i}: VHDL=${v.regs[i]} JS=${ref.x[i]}`);
  for (let i = 0; i < 512; i++) if ((v.mem[i] || 0) !== (ref.mem[i] | 0)) dif.push(`mem[${i}]: VHDL=${v.mem[i] || 0} JS=${ref.mem[i]}`);
  return dif.length ? { ok: false, msg: dif.slice(0, 6).join('; ') } : { ok: true, pasos: ref.pasos, ciclos: v.fin };
}

const PRUEBAS = [];
PRUEBAS.push(['todas las instrucciones RV32I', `
    addi x1, x0, -5
    addi x2, x0, 7
    add x3, x1, x2
    sub x4, x1, x2
    sll x5, x2, x2
    slt x6, x1, x2
    sltu x7, x1, x2
    xor x8, x1, x2
    srl x9, x1, x2
    sra x10, x1, x2
    or x11, x1, x2
    and x12, x1, x2
    slti x13, x1, 3
    sltiu x14, x1, 3
    xori x15, x1, 255
    ori x16, x1, 1024
    andi x17, x1, 255
    slli x18, x2, 4
    srli x19, x1, 4
    srai x20, x1, 4
    lui x21, 74565
    auipc x22, 1
    sw x1, 0(x0)
    sh x2, 6(x0)
    sb x2, 9(x0)
    sb x1, 11(x0)
    lw x23, 0(x0)
    lh x24, 6(x0)
    lhu x25, 2(x0)
    lb x26, 11(x0)
    lbu x27, 11(x0)
    lh x28, 0(x0)
    lhu x29, 0(x0)
    beq x1, x1, a1
    addi x30, x0, 111
a1:
    bne x1, x2, a2
    addi x30, x0, 112
a2:
    blt x1, x2, a3
    addi x30, x0, 113
a3:
    bge x2, x1, a4
    addi x30, x0, 114
a4:
    bltu x2, x1, a5
    addi x30, x0, 115
a5:
    bgeu x1, x2, a6
    addi x30, x0, 116
a6:
    jal x31, f
    addi x30, x30, 1
    jal x0, fin
f:
    addi x30, x30, 100
    jalr x0, 0(x31)
fin:
    beq x0, x0, fin`]);
for (const [n, c, k] of require('./casos_c.js')) PRUEBAS.push(['C: ' + n, A.generarRISCV(A.parse(A.lex(c))).asm]);
const nf = +process.argv[2] || 0;
if (nf) {   // programas RISC-V aleatorios
  let seed = +process.argv[3] || 99;
  const rnd = n => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >>> 8) % n; };
  const pick = a => a[rnd(a.length)], X = () => 'x' + (1 + rnd(31));
  for (let t = 0; t < nf; t++) {
    const L = []; let lab = 0;
    for (let r = 1; r < 12; r++) L.push(`addi x${r}, x0, ${pick([0, 1, -1, 5, -9, 2047, -2048, 300])}`);
    for (let i = 0, n = 30 + rnd(40); i < n; i++) {
      const k = rnd(9);
      if (k <= 2) L.push(`${pick(['add', 'sub', 'and', 'or', 'xor', 'slt', 'sltu', 'sll', 'srl', 'sra'])} ${X()}, ${X()}, ${X()}`);
      else if (k === 3) L.push(`${pick(['addi', 'andi', 'ori', 'xori', 'slti', 'sltiu'])} ${X()}, ${X()}, ${rnd(4096) - 2048}`);
      else if (k === 4) L.push(`${pick(['slli', 'srli', 'srai'])} ${X()}, ${X()}, ${rnd(32)}`);
      else if (k === 5) L.push(pick([`sw ${X()}, ${4 * rnd(100)}(x0)`, `lw ${X()}, ${4 * rnd(100)}(x0)`]));
      else if (k === 6) { const o = rnd(400); L.push(pick([`sb ${X()}, ${o}(x0)`, `sh ${X()}, ${o & ~1}(x0)`, `lb ${X()}, ${o}(x0)`, `lbu ${X()}, ${o}(x0)`, `lh ${X()}, ${o & ~1}(x0)`, `lhu ${X()}, ${o & ~1}(x0)`])); }
      else if (k === 7) { const e = 'F' + lab++; L.push(`${pick(['beq', 'bne', 'blt', 'bge', 'bltu', 'bgeu'])} ${X()}, ${X()}, ${e}`, `addi ${X()}, ${X()}, ${rnd(100)}`, e + ':'); }
      else L.push(pick([`lui ${X()}, ${rnd(1 << 20)}`, `auipc ${X()}, ${rnd(1 << 20)}`]));
    }
    L.push('fin:', 'beq x0, x0, fin');
    PRUEBAS.push(['aleatorio ' + t, L.join('\n')]);
  }
}
let fallos = 0;
for (const [n, asm] of PRUEBAS) {
  const r = comparar(n, asm);
  console.log((r.ok ? 'OK   ' : 'FALLA ') + n + (r.ok ? `  (${r.pasos} instrucciones, ${r.ciclos} ciclos VHDL)` : '  ' + r.msg));
  if (!r.ok) fallos++;
}
console.log(fallos ? `\n${fallos} fallo(s)` : '\nProcesador VHDL: todo OK');
process.exit(fallos ? 1 : 0);
