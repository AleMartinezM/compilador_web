// Traductor entre arquitecturas: RISC-V <-> MIPS <-> ARM, con texto ensamblador y con binario (hex).
// Cada programa C (compilado a RISC-V) se traduce por todos los caminos y se compara la memoria final.
const fs = require('fs'), path = require('path');
const src = ['compilador', 'riscv', 'mips', 'arm', 'procesador', 'traductor', 'salida'].map(f => fs.readFileSync(path.join(__dirname, `../js/${f}.js`), 'utf8')).join('\n') + '\n' + fs.readFileSync(__dirname + '/motores.js', 'utf8');
const A = new Function(src + ';return {lex,parse,generarRISCV,ensamblar,ejecutar,riscvAMIPS,ensamblarMIPS,ejecutarMIPS,desensamblarMIPS,riscvAARM,ensamblarARM,ejecutarARM,desensamblarARM,desensamblar,traducirEntreArquitecturas,aHex}')();
const casos = require('./casos_c.js');
const filtro = process.argv[2];
let fallos = 0, total = 0;
const memDe = (arq, words, delay) => arq === 'riscv' ? A.ejecutar(words).mem : arq === 'mips' ? A.ejecutarMIPS(words, { delaySlot: delay }).mem : A.ejecutarARM(words).mem;
for (const [nombre, codigo, n] of casos) {
  if (filtro && !nombre.includes(filtro)) continue;
  const rv = A.generarRISCV(A.parse(A.lex(codigo))).asm, wrv = A.ensamblar(rv), ref = Array.from(A.ejecutar(wrv).mem.slice(0, n));
  const asm = { riscv: rv };
  asm.mips = A.riscvAMIPS(rv, { delaySlot: true });
  asm.arm = A.riscvAARM(rv);
  const palabras = { riscv: wrv, mips: A.ensamblarMIPS(asm.mips), arm: A.ensamblarARM(asm.arm) };
  const res = [];
  for (const o of ['riscv', 'mips', 'arm']) for (const d of ['riscv', 'mips', 'arm']) {
    if (o === d) continue;
    for (const forma of ['texto', 'binario']) {
      total++;
      const entrada = forma === 'texto' ? asm[o] : A.aHex(palabras[o]);
      try {
        const r = A.traducirEntreArquitecturas(o, d, entrada, { delaySlot: true });
        const mem = Array.from(memDe(d, r.wordsDestino, true).slice(0, n));
        if (mem.join() !== ref.join()) { fallos++; res.push(`${o}->${d} (${forma}): resultado distinto`); }
      } catch (e) { fallos++; res.push(`${o}->${d} (${forma}): ${e.message.slice(0, 90)}`); }
    }
  }
  console.log((res.length ? 'FALLA ' : 'OK    ') + nombre + (res.length ? '\n   ' + res.join('\n   ') : ''));
}
console.log(fallos ? `\n${fallos} de ${total} traducciones fallaron` : `\nTodas las traducciones OK (${total})`);
process.exit(fallos ? 1 : 0);
