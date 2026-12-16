// Prueba aleatoria: programas RISC-V al azar (muchos registros, memoria, saltos) deben dar el mismo estado
// en el ejecutor RISC-V, el monociclo, el segmentado, MIPS y ARM (con derrame de registros).
// Uso: node pruebas/prueba_fuzz.js [semilla] [cantidad]
const fs = require('fs');
const src = ['compilador', 'riscv', 'mips', 'arm', 'procesador', 'traductor', 'salida'].map(f => fs.readFileSync(__dirname + `/../js/${f}.js`, 'utf8')).join('\n') + '\n' + fs.readFileSync(__dirname + '/motores.js', 'utf8');
const A = new Function(src + ';return {ensamblar,ejecutar,simularPipeline5Etapas,simularProcesadorMonociclo,riscvAMIPS,ensamblarMIPS,ejecutarMIPS,MAPA_RV_MIPS,riscvAARMDetallado,ensamblarARM,ejecutarARM,valorRegARM,traducirEntreArquitecturas}')();
let seed = +process.argv[2] || 12345; const N = +process.argv[3] || 150;
const rnd = n => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
const pick = a => a[rnd(a.length)];
const POOL = [...Array.from({ length: 23 }, (_, i) => 5 + i), 28, 29, 30, 31];
const X = () => 'x' + pick(POOL);

function programa() {
  const L = [], n = 25 + rnd(60); let lab = 0;
  const usados = [];
  // inicializar registros con valores variados (constantes grandes con lui+addi)
  for (const r of POOL.slice(0, 6 + rnd(POOL.length - 6))) {
    const v = pick([0, 1, -1, 7, -8, 100, 2047, -2048, 123456, -987654, 0x7fffffff, -0x80000000]);
    const lo = (v << 20) >> 20, hi = ((v - lo) >>> 12) & 0xFFFFF;
    if (v >= -2048 && v <= 2047) L.push(`addi x${r}, x0, ${v}`); else { L.push(`lui x${r}, ${hi}`); if (lo) L.push(`addi x${r}, x${r}, ${lo}`); }
  }
  for (let i = 0; i < n; i++) {
    const k = rnd(10);
    if (k <= 2) L.push(`${pick(['add', 'sub', 'and', 'or', 'xor', 'slt', 'sltu', 'sll', 'srl', 'sra'])} ${X()}, ${X()}, ${X()}`);
    else if (k === 3) L.push(`${pick(['addi', 'andi', 'ori', 'xori', 'slti', 'sltiu'])} ${X()}, ${X()}, ${rnd(4096) - 2048}`);
    else if (k === 4) L.push(`${pick(['slli', 'srli', 'srai'])} ${X()}, ${X()}, ${rnd(32)}`);
    else if (k === 5) L.push(`sw ${X()}, ${4 * rnd(200)}(x0)`);
    else if (k === 6) L.push(`lw ${X()}, ${4 * rnd(200)}(x0)`);
    else if (k === 7) { const o = rnd(800); L.push(pick([`sb ${X()}, ${o}(x0)`, `sh ${X()}, ${o & ~1}(x0)`, `lb ${X()}, ${o}(x0)`, `lbu ${X()}, ${o}(x0)`, `lh ${X()}, ${o & ~1}(x0)`, `lhu ${X()}, ${o & ~1}(x0)`])); }
    else if (k === 8) { const e = 'F' + lab++; L.push(`${pick(['beq', 'bne', 'blt', 'bge', 'bltu', 'bgeu'])} ${X()}, ${X()}, ${e}`); for (let j = 0, m = 1 + rnd(3); j < m; j++) L.push(`addi ${X()}, ${X()}, ${rnd(100)}`); L.push(e + ':'); }
    else { const t = X(); L.push(`lui ${t}, ${rnd(1 << 20)}`); }
  }
  L.push('fin:', 'beq x0, x0, fin');
  return L.join('\n');
}
let fallos = 0;
for (let t = 0; t < N; t++) {
  const asm = programa();
  const reportar = (m, extra = '') => { fallos++; console.log(`FALLA #${t}: ${m} ${extra}`); if (fallos <= 3) fs.writeFileSync(`/tmp/fuzz_fallo_${t}.s`, asm); };
  let w, ref;
  try { w = A.ensamblar(asm); ref = A.ejecutar(w); } catch (e) { reportar('RV', e.message); continue; }
  const regs = POOL;
  try {
    const p = A.simularPipeline5Etapas(w);
    if (regs.some(r => p.x[r] !== ref.x[r]) || p.mem.join() !== ref.mem.join()) reportar('segmentado');
    const m = A.simularProcesadorMonociclo(w); const ms = m.ciclos[m.ciclos.length - 1].xSnapshot;
    if (regs.some(r => ms[r] !== ref.x[r])) reportar('monociclo');
  } catch (e) { reportar('CPU', e.message); }
  try {
    const mw = A.ensamblarMIPS(A.riscvAMIPS(asm, { delaySlot: t % 2 === 0 })), mr = A.ejecutarMIPS(mw, { delaySlot: t % 2 === 0 });
    const bad = regs.filter(r => mr.r[A.MAPA_RV_MIPS[r]] !== ref.x[r]);
    if (bad.length || mr.mem.join() !== ref.mem.join()) reportar('MIPS', bad.map(r => 'x' + r).join(','));
  } catch (e) { reportar('MIPS', e.message); }
  try {
    const d = A.riscvAARMDetallado(asm), ar = A.ejecutarARM(A.ensamblarARM(d.asm));
    const bad = regs.filter(r => d.mapa[r] && A.valorRegARM(d.mapa, r, ar) !== ref.x[r]);
    const lim = 1920 / 4;
    if (bad.length || ar.mem.slice(0, lim).join() !== ref.mem.slice(0, lim).join()) reportar('ARM', bad.map(r => 'x' + r).join(',') + ` derrame=${d.derrame}`);
  } catch (e) { reportar('ARM', e.message); }
}
console.log(fallos ? `\n${fallos} fallo(s) en ${N} programas` : `\nTodo OK (${N} programas aleatorios)`);
process.exit(fallos ? 1 : 0);
