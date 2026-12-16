// Desensamblador: palabras -> texto -> palabras debe ser identidad, en RISC-V, MIPS y ARM.
const fs = require('fs'), path = require('path');
const src = ['compilador', 'riscv', 'mips', 'arm', 'procesador', 'traductor', 'salida'].map(f => fs.readFileSync(path.join(__dirname, `../js/${f}.js`), 'utf8')).join('\n') + '\n' + fs.readFileSync(__dirname + '/motores.js', 'utf8');
const A = new Function(src + ';return {lex,parse,generarRISCV,ensamblar,desensamblar,riscvAMIPS,ensamblarMIPS,desensamblarMIPS,riscvAARM,ensamblarARM,desensamblarARM}')();
const limpiar = t => t.split('\n').map(l => l.replace(/^\s*0x[0-9a-f]+\s*:\s*/i, '').trim()).filter(Boolean).join('\n');
let fallos = 0, total = 0;
const casos = require('./casos_c.js');
const extra = [['todas RV', `addi x1,x0,-5\nadd x3,x1,x2\nsub x4,x1,x2\nsll x5,x2,x2\nslt x6,x1,x2\nsltu x7,x1,x2\nxor x8,x1,x2\nsrl x9,x1,x2\nsra x10,x1,x2\nor x11,x1,x2\nand x12,x1,x2\nslti x13,x1,3\nsltiu x14,x1,3\nxori x15,x1,255\nori x16,x1,1024\nandi x17,x1,255\nslli x18,x2,4\nsrli x19,x1,4\nsrai x20,x1,4\nlui x21,74565\nauipc x22,1\nsw x1,0(x0)\nsh x2,6(x0)\nsb x2,9(x0)\nlw x23,0(x0)\nlh x24,6(x0)\nlhu x25,2(x0)\nlb x26,11(x0)\nlbu x27,11(x0)\nbeq x1,x1,8\nbne x1,x2,-8\nblt x1,x2,8\nbge x2,x1,8\nbltu x2,x1,8\nbgeu x1,x2,8\njal x31,8\njalr x0,0(x31)`]];
const progs = casos.map(([n, c]) => [n, A.generarRISCV(A.parse(A.lex(c))).asm]).concat(extra.map(([n, a]) => [n, a]));
for (const [n, rv] of progs) {
  const res = [];
  const wrv = A.ensamblar(rv);
  total++; try { const w2 = A.ensamblar(limpiar(A.desensamblar(wrv))); if (w2.join() !== wrv.join()) res.push('RISC-V'); } catch (e) { res.push('RISC-V: ' + e.message); }
  if (n !== 'todas RV') {
    const wm = A.ensamblarMIPS(A.riscvAMIPS(rv, { delaySlot: true }));
    total++; try { const w2 = A.ensamblarMIPS(limpiar(A.desensamblarMIPS(wm))); if (w2.join() !== wm.join()) res.push('MIPS'); } catch (e) { res.push('MIPS: ' + e.message); }
    const wa = A.ensamblarARM(A.riscvAARM(rv));
    total++; try { const w2 = A.ensamblarARM(limpiar(A.desensamblarARM(wa))); if (w2.join() !== wa.join()) res.push('ARM'); } catch (e) { res.push('ARM: ' + e.message); }
  }
  if (res.length) fallos++;
  console.log((res.length ? 'FALLA ' : 'OK    ') + n + (res.length ? '  ' + res.join(', ') : ''));
}
console.log(fallos ? `\n${fallos} programa(s) con diferencias` : `\nDesensambladores OK (${total} ciclos binario→texto→binario)`);
process.exit(fallos ? 1 : 0);
