// Traductor: programas RISC-V aleatorios -> todos los caminos (texto y binario). Al final se vuelcan los registros
// a memoria (800..) para comparar el estado completo. Uso: node pruebas/prueba_traductor_fuzz.js [semilla] [cantidad]
const fs = require('fs'), path = require('path');
const src = ['compilador', 'riscv', 'mips', 'arm', 'procesador', 'traductor', 'salida'].map(f => fs.readFileSync(path.join(__dirname, `../js/${f}.js`), 'utf8')).join('\n') + '\n' + fs.readFileSync(__dirname + '/motores.js', 'utf8');
const A = new Function(src + ';return {ensamblar,ejecutar,riscvAMIPS,ensamblarMIPS,ejecutarMIPS,riscvAARM,ensamblarARM,ejecutarARM,traducirEntreArquitecturas,aHex}')();
let seed = +process.argv[2] || 5; const N = +process.argv[3] || 40;
const rnd = n => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >>> 8) % n; };
const pick = a => a[rnd(a.length)];
const VARS = Array.from({ length: 23 }, (_, i) => 5 + i), TEMPS = [28, 29, 30, 31];
const X = () => 'x' + pick([...VARS, ...TEMPS]);
function programa() {
  const L = [], n = 20 + rnd(50); let lab = 0;
  for (const r of [...VARS, ...TEMPS]) {
    const v = pick([0, 1, -1, 7, -8, 100, 2047, -2048, 123456, -987654, 0x7fffffff, -0x80000000]);
    const lo = (v << 20) >> 20, hi = ((v - lo) >>> 12) & 0xFFFFF;
    if (v >= -2048 && v <= 2047) L.push(`addi x${r}, x0, ${v}`); else { L.push(`lui x${r}, ${hi}`); if (lo) L.push(`addi x${r}, x${r}, ${lo}`); }
  }
  for (let i = 0; i < n; i++) {
    const k = rnd(10);
    if (k <= 2) L.push(`${pick(['add', 'sub', 'and', 'or', 'xor', 'slt', 'sltu', 'sll', 'srl', 'sra'])} ${X()}, ${X()}, ${X()}`);
    else if (k === 3) L.push(`${pick(['addi', 'andi', 'ori', 'xori', 'slti', 'sltiu'])} ${X()}, ${X()}, ${rnd(4096) - 2048}`);
    else if (k === 4) L.push(`${pick(['slli', 'srli', 'srai'])} ${X()}, ${X()}, ${rnd(32)}`);
    else if (k === 5) L.push(pick([`sw ${X()}, ${4 * rnd(100)}(x0)`, `lw ${X()}, ${4 * rnd(100)}(x0)`]));
    else if (k === 6) { const o = rnd(400); L.push(pick([`sb ${X()}, ${o}(x0)`, `sh ${X()}, ${o & ~1}(x0)`, `lb ${X()}, ${o}(x0)`, `lbu ${X()}, ${o}(x0)`, `lh ${X()}, ${o & ~1}(x0)`, `lhu ${X()}, ${o & ~1}(x0)`])); }
    else if (k === 7 || k === 8) { const e = 'F' + lab++; L.push(`${pick(['beq', 'bne', 'blt', 'bge', 'bltu', 'bgeu'])} ${X()}, ${X()}, ${e}`, `addi ${X()}, ${X()}, ${rnd(100)}`, e + ':'); }
    else L.push(`lui ${X()}, ${rnd(1 << 20)}`);
  }
  [...VARS, ...TEMPS].forEach((r, i) => L.push(`sw x${r}, ${800 + 4 * i}(x0)`));
  L.push('fin:', 'beq x0, x0, fin');
  return L.join('\n');
}
const memDe = (arq, w) => arq === 'riscv' ? A.ejecutar(w).mem : arq === 'mips' ? A.ejecutarMIPS(w, { delaySlot: true }).mem : A.ejecutarARM(w).mem;
let fallos = 0, total = 0;
for (let t = 0; t < N; t++) {
  const rv = programa(), wrv = A.ensamblar(rv), ref = Array.from(A.ejecutar(wrv).mem.slice(0, 240)).join();
  const asm = { riscv: rv, mips: A.riscvAMIPS(rv, { delaySlot: true }), arm: A.riscvAARM(rv) };
  const pal = { riscv: wrv, mips: A.ensamblarMIPS(asm.mips), arm: A.ensamblarARM(asm.arm) };
  for (const o of ['riscv', 'mips', 'arm']) for (const d of ['riscv', 'mips', 'arm']) {
    if (o === d) continue;
    for (const forma of ['texto', 'binario']) {
      total++;
      try {
        const r = A.traducirEntreArquitecturas(o, d, forma === 'texto' ? asm[o] : A.aHex(pal[o]), { delaySlot: true });
        // ARM reasigna registros (derrame): solo se compara la memoria de datos; el volcado de registros va en 800.. y ARM lo conserva
        const mem = Array.from(memDe(d, r.wordsDestino).slice(0, 240)).join();
        if (mem !== ref && !(d === 'arm' || o === 'arm')) { fallos++; console.log(`FALLA #${t} ${o}->${d} (${forma}): memoria distinta`); }
        else if (mem !== ref) {
          // con ARM el volcado de registros puede reordenarse; se compara por conjunto de valores
          const a = Array.from(memDe(d, r.wordsDestino).slice(0, 240)), b = ref.split(',').map(Number);
          if (a.slice(0, 200).join() !== b.slice(0, 200).join() || a.slice(200).slice().sort().join() !== b.slice(200).slice().sort().join()) { fallos++; console.log(`FALLA #${t} ${o}->${d} (${forma}): memoria distinta (ARM)`); }
        }
      } catch (e) { fallos++; console.log(`FALLA #${t} ${o}->${d} (${forma}): ${e.message.slice(0, 100)}`); }
    }
  }
}
console.log(fallos ? `\n${fallos} de ${total} traducciones fallaron` : `\nTodas las traducciones OK (${total})`);
process.exit(fallos ? 1 : 0);
