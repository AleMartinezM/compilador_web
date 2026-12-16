// Prueba: cargas/almacenamientos de byte y media palabra (lb lh lbu lhu sb sh) y saltos sin signo
// en RISC-V, MIPS y ARM, más las traducciones cruzadas. Uso: node pruebas/prueba_memoria.js
const fs = require('fs');
const ARCHS = ['compilador', 'riscv', 'mips', 'arm', 'procesador', 'traductor', 'salida'];
const src = ARCHS.map(f => fs.readFileSync(__dirname + `/../js/${f}.js`, 'utf8')).join('\n') + '\n' + fs.readFileSync(__dirname + '/motores.js', 'utf8');
const api = new Function(src + `; return {ensamblar, desensamblar, ejecutar, ensamblarMIPS, desensamblarMIPS, ejecutarMIPS,
  ensamblarARM, desensamblarARM, ejecutarARM, riscvAMIPS, riscvAARM, simularPipeline5Etapas, simularProcesadorMonociclo,
  traducirEntreArquitecturas, MAPA_RV_MIPS, MAPA_RV_ARM, riscvAARMDetallado, valorRegARM};`)();

const RV = `
  addi x5, x0, -1
  sw   x5, 0(x0)
  addi x6, x0, 127
  sb   x6, 1(x0)
  lw   x7, 0(x0)
  lb   x8, 0(x0)
  lbu  x9, 0(x0)
  lh   x10, 2(x0)
  lhu  x11, 2(x0)
  addi x12, x0, -2
  sh   x12, 4(x0)
  lhu  x13, 4(x0)
  lb   x14, 5(x0)
  lh   x15, 4(x0)
fin:
  beq x0, x0, fin
`;
// Saltos sin signo: 3 <u -3 (0xFFFFFFFD) es verdadero; con 'blt' (con signo) sería falso
const RV_SALTOS = `
  addi x5, x0, 3
  addi x6, x0, -3
  bltu x5, x6, menor
  addi x7, x0, 111
menor:
  addi x8, x0, 222
  bgeu x6, x5, fin
  addi x9, x0, 333
fin:
  beq x0, x0, fin
`;

let fallos = 0;
const ok = (nombre, cond, extra = '') => { console.log((cond ? 'OK   ' : 'FALLA ') + nombre + (cond ? '' : '  ' + extra)); if (!cond) fallos++; };
const regs = [5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];

// --- RISC-V: ejecutor, monociclo y segmentado coinciden
const w = api.ensamblar(RV);
const ref = api.ejecutar(w);
const mono = api.simularProcesadorMonociclo(w);
const monoRegs = (mono.ciclos || mono)[(mono.ciclos || mono).length - 1].xSnapshot;
const pipe = api.simularPipeline5Etapas(w);
ok('RV ejecutor: valores esperados', [ref.x[7], ref.x[8], ref.x[9], ref.x[10], ref.x[11], ref.x[13], ref.x[14], ref.x[15]].join() === '-32769,-1,255,-1,65535,65534,-1,-2',
   ref.x.slice(5, 16).join());
ok('RV monociclo = ejecutor', regs.every(r => monoRegs[r] === ref.x[r]));
ok('RV segmentado = ejecutor', regs.every(r => pipe.x[r] === ref.x[r]) && pipe.mem.slice(0, 2).join() === ref.mem.slice(0, 2).join());

// --- ida y vuelta binario -> ensamblador -> binario
const re = api.ensamblar(api.desensamblar(w).split('\n').map(l => l.replace(/^0x[0-9a-f]+:\s*/, '')).filter(l => !l.startsWith('.word')).join('\n').replace(/(b\w+ x\d+, x\d+, )(-?\d+)/g, '$1$2'));
ok('RV desensamblar -> ensamblar reproduce el binario', re.join() === w.join());

// --- MIPS y ARM
for (const [nombre, tr, asmb, ejec, mapa] of [
  ['MIPS', api.riscvAMIPS, api.ensamblarMIPS, a => api.ejecutarMIPS(a, { delaySlot: false }), api.MAPA_RV_MIPS],
  ['ARM', api.riscvAARM, api.ensamblarARM, a => api.ejecutarARM(a), api.MAPA_RV_ARM]]) {
  try {
    const det = nombre === 'ARM' ? api.riscvAARMDetallado(RV) : null;
    const asm = nombre === 'MIPS' ? tr(RV, { delaySlot: false }) : det.asm;
    const ws = asmb(asm), r = ejec(ws);
    const rr = r.r || r.regs || r.x;
    const leer = x => nombre === 'ARM' ? api.valorRegARM(det.mapa, x, r) : rr[mapa[x]];
    ok(`${nombre} memoria = RISC-V`, r.mem.slice(0, 2).join() === ref.mem.slice(0, 2).join(), r.mem.slice(0, 2).join());
    ok(`${nombre} registros = RISC-V`, regs.every(x => leer(x) === ref.x[x]), regs.map(x => `x${x}:${leer(x)}/${ref.x[x]}`).join(' '));
  } catch (e) { ok(`${nombre} traducción/ejecución`, false, e.message); }
}

// --- desensambladores MIPS y ARM muestran las variantes
const dM = api.desensamblarMIPS(api.ensamblarMIPS(api.riscvAMIPS(RV, { delaySlot: false })));
ok('MIPS desensambla lb/lbu/lh/lhu/sb/sh', ['lb ', 'lbu ', 'lh ', 'lhu ', 'sb ', 'sh '].every(m => dM.includes(m)));
const dA = api.desensamblarARM(api.ensamblarARM(api.riscvAARM(RV)));
ok('ARM desensambla ldrb/ldrsb/ldrh/ldrsh/strb/strh', ['ldrb', 'ldrsb', 'ldrh', 'ldrsh', 'strb', 'strh'].every(m => dA.includes(m + ' ')));

// --- traducción cruzada (RV <-> MIPS <-> ARM) conservando las instrucciones de memoria
for (const [o, d] of [['riscv', 'mips'], ['riscv', 'arm'], ['mips', 'riscv'], ['arm', 'riscv'], ['mips', 'arm'], ['arm', 'mips']]) {
  try {
    const fuente = o === 'riscv' ? RV : (o === 'mips' ? api.riscvAMIPS(RV, { delaySlot: false }) : api.riscvAARM(RV));
    const t = api.traducirEntreArquitecturas(o, d, fuente, { delaySlot: false });
    const wr = api.ensamblar(t.asmRV), er = api.ejecutar(wr);
    ok(`traducir ${o} -> ${d}`, er.mem.slice(0, 2).join() === ref.mem.slice(0, 2).join() && /lbu|lhu|sb |sh |ldrb|strh|lb |lh /.test(t.asmDestino),
       er.mem.slice(0, 2).join());
  } catch (e) { ok(`traducir ${o} -> ${d}`, false, e.message); }
}

// --- saltos sin signo en los 3 modelos de ejecución y en las 3 arquitecturas
{
  const ws2 = api.ensamblar(RV_SALTOS), r0 = api.ejecutar(ws2), mo = api.simularProcesadorMonociclo(ws2), pi = api.simularPipeline5Etapas(ws2);
  const esp = '0,222,0';
  const moRegs = (mo.ciclos || mo)[(mo.ciclos || mo).length - 1].xSnapshot;
  ok('bltu/bgeu ejecutor RV (esperado 0,222,0)', [r0.x[7], r0.x[8], r0.x[9]].join() === esp, [r0.x[7], r0.x[8], r0.x[9]].join());
  ok('bltu/bgeu monociclo', [moRegs[7], moRegs[8], moRegs[9]].join() === esp);
  ok('bltu/bgeu segmentado (flush de las 3 instrucciones)', [pi.x[7], pi.x[8], pi.x[9]].join() === esp, [pi.x[7], pi.x[8], pi.x[9]].join());
  const m = api.ejecutarMIPS(api.ensamblarMIPS(api.riscvAMIPS(RV_SALTOS, { delaySlot: false })), { delaySlot: false });
  ok('bltu/bgeu MIPS', [m.r[api.MAPA_RV_MIPS[7]], m.r[api.MAPA_RV_MIPS[8]], m.r[api.MAPA_RV_MIPS[9]]].join() === esp);
  const dS = api.riscvAARMDetallado(RV_SALTOS), ar = api.ejecutarARM(api.ensamblarARM(dS.asm));
  ok('bltu/bgeu ARM', [7, 8, 9].map(x => api.valorRegARM(dS.mapa, x, ar)).join() === esp);
}
console.log(fallos ? `\n${fallos} fallo(s)` : '\nTodo OK');
process.exit(fallos ? 1 : 0);
