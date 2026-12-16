// Banco diferencial: compila C con gcc (oraculo) y con este compilador; compara el arreglo global out[].
// Los programas son puro codigo dentro de main y declaran "int out[N];" como PRIMER dato de main (queda en la direccion 0).
// Para gcc, esa declaracion se mueve a global para poder imprimirla.
const fs = require('fs'), cp = require('child_process');
const src = ['compilador', 'riscv', 'mips', 'arm', 'procesador', 'traductor', 'salida'].map(f => fs.readFileSync(__dirname + `/../js/${f}.js`, 'utf8')).join('\n') + '\n' + fs.readFileSync(__dirname + '/motores.js', 'utf8');
const A = new Function(src + ';return {lex,parse,generarRISCV,ensamblar,ejecutar,simularPipeline5Etapas,simularProcesadorMonociclo,riscvAMIPS,ensamblarMIPS,ejecutarMIPS,MAPA_RV_MIPS,riscvAARMDetallado,ensamblarARM,ejecutarARM,valorRegARM}')();

function gcc(codigo, n) {
  const d = fs.mkdtempSync('/tmp/gccb_');
  const mo = /int out\[(\d+)\];/.exec(codigo);
  fs.writeFileSync(d + '/p.c', `int out[${mo[1]}];\n` + codigo.replace(mo[0], ''));
  fs.writeFileSync(d + '/m.c', `#include <stdio.h>\n#include "p.c"\n#undef main\nint main(){ prog_main(); for(int i=0;i<${n};i++) printf("%d\\n", out[i]); return 0; }\n`);
  const r = cp.spawnSync('gcc', ['-O0', '-fwrapv', '-w', '-Dmain=prog_main', '-o', d + '/a', d + '/m.c'], { encoding: 'utf8' });
  if (r.status !== 0) { return { error: r.stderr }; }
  const e = cp.spawnSync(d + '/a', [], { encoding: 'utf8', timeout: 10000 });
  fs.rmSync(d, { recursive: true, force: true });
  return { v: e.stdout.trim().split('\n').map(Number) };
}
// motores = ['rv','mono','pipe','mips','arm']
function nuestro(codigo, n, motores) {
  const comp = A.generarRISCV(A.parse(A.lex(codigo))), w = A.ensamblar(comp.asm), res = {};
  const ref = A.ejecutar(w); res.rv = Array.from(ref.mem.slice(0, n)).map(x => x | 0);
  if (motores.includes('pipe')) { const p = A.simularPipeline5Etapas(w); res.pipe = Array.from(p.mem.slice(0, n)).map(x => x | 0); }
  if (motores.includes('mono')) { const m = A.simularProcesadorMonociclo(w); res.mono = Array.from(m.mem.slice(0, n)).map(x => x | 0); }
  if (motores.includes('mips')) { const mw = A.ensamblarMIPS(A.riscvAMIPS(comp.asm, { delaySlot: true })); res.mips = Array.from(A.ejecutarMIPS(mw, { delaySlot: true }).mem.slice(0, n)).map(x => x | 0); }
  if (motores.includes('arm')) { const d = A.riscvAARMDetallado(comp.asm); res.arm = Array.from(A.ejecutarARM(A.ensamblarARM(d.asm)).mem.slice(0, n)).map(x => x | 0); }
  res.asm = comp.asm; res.pasos = ref.pasos;
  return res;
}
function probar(nombre, codigo, n, motores = ['mono', 'pipe', 'mips', 'arm']) {
  const g = gcc(codigo, n);
  if (g.error) return { ok: false, msg: 'gcc: ' + g.error.split('\n')[0] };
  let r; try { r = nuestro(codigo, n, motores); } catch (e) { return { ok: false, msg: 'compilador/ejecucion: ' + e.message }; }
  const mal = [];
  for (const k of ['rv', ...motores.filter(m => r[m])]) if (r[k] && r[k].join() !== g.v.join()) mal.push(`${k}: ${r[k].join(',')}`);
  return mal.length ? { ok: false, msg: `esperado ${g.v.join(',')} | ${mal.join(' | ')}`, asm: r.asm } : { ok: true, pasos: r.pasos };
}
module.exports = { probar, gcc, nuestro, A };
if (require.main === module) {
  const casos = require('./casos_c.js');
  let fallos = 0;
  for (const [nombre, codigo, n] of casos) {
    const r = probar(nombre, codigo, n);
    console.log((r.ok ? 'OK   ' : 'FALLA ') + nombre + (r.ok ? `  (${r.pasos} pasos)` : '  ' + r.msg));
    if (!r.ok) fallos++;
  }
  console.log(fallos ? `\n${fallos} fallo(s)` : '\nTodo OK');
  process.exit(fallos ? 1 : 0);
}
