// Fuzzing diferencial de C: programas aleatorios deterministas (sin UB) -> gcc vs este compilador.
// Uso: node pruebas/fuzz_c.js [semilla] [cantidad] [cada_cuantos_prueba_todos_los_motores]
const { probar } = require('./banco_c.js');
let seed = +process.argv[2] || 1; const N = +process.argv[3] || 100, TODOS = +process.argv[4] || 5;
const rnd = n => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >>> 8) % n; };
const pick = a => a[rnd(a.length)];
const CONST = ['0', '1', '2', '3', '7', '10', '255', '1000', '2047', '2048', '-1', '-5', '-2048', '-2049', '65535', '100000', '0x7fffffff', '-2147483647', '0x12345678', '123456789', '-98765'];

function programa() {
  const nv = 3 + rnd(5), vars = Array.from({ length: nv }, (_, i) => 'v' + i);
  const expr = (d, nombres) => {
    if (d <= 0 || rnd(5) === 0) {
      const k = rnd(6);
      if (k <= 1) return pick(CONST);
      if (k === 2 && arr) return `arr[(${pick(nombres)}) & 7]`;
      return pick(nombres);
    }
    const k = rnd(12), a = () => expr(d - 1, nombres), b = () => expr(d - 1, nombres);
    if (k <= 3) return `(${a()} ${pick(['+', '-', '*', '&', '|', '^'])} ${b()})`;
    if (k === 4) return `(${a()} ${pick(['/', '%'])} ((${b()} & 255) | 1))`;
    if (k === 5) return `(${a()} ${pick(['<<', '>>'])} (${b()} & 31))`;
    if (k === 6) return `(${a()} ${pick(['<', '>', '<=', '>=', '==', '!='])} ${b()})`;
    if (k === 7) return `(${a()} ${pick(['&&', '||'])} ${b()})`;
    if (k === 8) return `(${pick(["-", "~", "!"])} ${a()})`;
    if (k === 11 && arr) return `arr[(${a()}) & 7]`;
    return `(${a()} + ${b()})`;
  };
  let arr = rnd(3) > 0;
  const body = [];
  const sent = (d, enBucle) => {
    const k = rnd(10);
    const asig = () => { const v = pick(vars); return pick([`${v} = ${expr(3, vars)};`, `${v} ${pick(['+=', '-=', '&=', '|=', '^='])} ${expr(2, vars)};`, `${v}++;`, `${v}--;`]); };
    if (d <= 0 || k <= 3) return asig();
    if (k === 4 && arr) return `arr[(${expr(2, vars)}) & 7] = ${expr(3, vars)};`;
    if (k === 5) return `if (${expr(2, vars)}) { ${sent(d - 1, enBucle)} ${sent(d - 1, enBucle)} } else { ${sent(d - 1, enBucle)} }`;
    if (k === 6) { const c = 'c' + rnd(1000); return `{ int ${c}; for (${c} = 0; ${c} < ${1 + rnd(6)}; ${c}++) { ${enBucle && rnd(3) === 0 ? 'if (' + expr(1, vars) + ') break;' : ''} ${sent(d - 1, true)} ${rnd(4) === 0 ? 'if (' + expr(1, vars) + ') continue;' : ''} ${sent(d - 1, true)} } }`; }
    if (k === 7) { const c = 'w' + rnd(1000); return `{ int ${c} = 0; while (${c} < ${1 + rnd(5)}) { ${c}++; ${rnd(3) === 0 ? 'if (' + expr(1, vars) + ') continue;' : ''} ${sent(d - 1, true)} } }`; }
    if (k === 8) { const c = 'd' + rnd(1000); return `{ int ${c} = 0; do { ${c}++; ${sent(d - 1, true)} ${rnd(3) === 0 ? 'if (' + expr(1, vars) + ') break;' : ''} } while (${c} < ${1 + rnd(4)}); }`; }
    return asig();
  };
  body.push(...vars.map((v, i) => `int ${v} = ${pick(CONST)};`));
  for (let i = 0, n = 3 + rnd(6); i < n; i++) body.push(sent(2 + rnd(2), false));
  const outs = [];
  vars.forEach((v, i) => outs.push(`out[${i}] = ${v};`));
  if (arr) for (let i = 0; i < 8; i++) outs.push(`out[${nv + i}] = arr[${i}];`);
  const nout = nv + (arr ? 8 : 0);
  const cab = `int out[${nout}];\n${arr ? 'int arr[8] = {' + Array.from({ length: 8 }, () => pick(CONST)).join(', ') + '};\n' : ''}`;
  return { codigo: `int main() {\n${cab}${body.join('\n')}\n${outs.join('\n')}\nreturn 0; }\n`, nout };
}

let fallos = 0, omit = 0;
for (let t = 0; t < N; t++) {
  const { codigo, nout } = programa();
  const r = probar('f' + t, codigo, nout, t % TODOS === 0 ? ['mono', 'pipe', 'mips', 'arm'] : []);
  if (!r.ok) {
    if (/demasiado compleja|Demasiadas variables/.test(r.msg)) { omit++; continue; }
    fallos++; console.log(`FALLA #${t}: ${r.msg.slice(0, 300)}`);
    if (fallos <= 3) require('fs').writeFileSync(`/tmp/fuzzc_${t}.c`, codigo);
  }
}
console.log(`${N} programas, ${fallos} fallo(s), ${omit} omitidos por límites del compilador`);
process.exit(fallos ? 1 : 0);
