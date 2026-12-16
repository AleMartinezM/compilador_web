// Ejecuta todas las pruebas del proyecto y muestra un resumen.  Uso: node pruebas/todas.js [--rapido]
// Requiere node y gcc (oraculo de C). Las pruebas VHDL requieren ghdl; si no esta instalado se omiten.
const cp = require('child_process'), path = require('path');
const rapido = process.argv.includes('--rapido');
const tiene = c => cp.spawnSync('sh', ['-c', `command -v ${c}`]).status === 0;
const T = [
  ['Memoria, lb/lh/sb/sh, bltu/bgeu', 'prueba_memoria.js'],
  ['Pipeline vs ejecutor', 'prueba_segmentado.js'],
  ['MIPS (con y sin slot de retardo)', 'prueba_mips.js'],
  ['Mensajes de error del compilador', 'prueba_errores.js'],
  ['Desensambladores (binario->texto->binario)', 'prueba_desensamblador.js'],
  ['Traductor entre ISAs (programas C)', 'prueba_traductor.js'],
  ['Traductor entre ISAs (aleatorio)', 'prueba_traductor_fuzz.js', [rapido ? '5' : '11', rapido ? '10' : '30']],
  ['RISC-V aleatorio en todos los motores', 'prueba_fuzz.js', ['1', rapido ? '40' : '200']],
];
if (tiene('gcc')) {
  T.push(['C vs gcc (17 programas, 5 motores)', 'banco_c.js']);
  T.push(['C aleatorio vs gcc', 'fuzz_c.js', ['1', rapido ? '40' : '200', '4']]);
} else console.log('(gcc no instalado: se omiten las pruebas de C contra gcc)');
if (tiene('ghdl')) T.push(['Procesador VHDL (GHDL) vs ejecutor', 'prueba_vhdl.js', rapido ? [] : ['15', '7']]);
else console.log('(ghdl no instalado: se omite la prueba del procesador VHDL)');
let fallos = 0;
for (const [nombre, f, args = []] of T) {
  const t0 = Date.now(), r = cp.spawnSync('node', [path.join(__dirname, f), ...args], { encoding: 'utf8', timeout: 900000, maxBuffer: 1 << 26 });
  const ok = r.status === 0, seg = ((Date.now() - t0) / 1000).toFixed(1);
  const ult = (r.stdout || '').trim().split('\n').filter(Boolean).pop() || (r.stderr || '').trim().split('\n').pop();
  console.log(`${ok ? 'OK    ' : 'FALLA '} ${nombre}  [${seg}s]  ${ok ? '' : '\n        ' + ult}`);
  if (!ok) fallos++;
}
console.log(fallos ? `\n${fallos} grupo(s) de pruebas con fallos` : '\nTODAS LAS PRUEBAS PASARON');
process.exit(fallos ? 1 : 0);
