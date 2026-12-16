// ===== COMPILADOR DE C (subconjunto "puro código dentro de main") A RISC-V RV32I =====
// Entrada: un único `int main() { ... }`. Se permite: int, arreglos int a[N], constantes de 32 bits,
// + - * / %  & | ^ ~ << >>  < > <= >= == !=  && || !, if/else, while, do-while, for, break, continue,
// ++ -- += -= (y demás asignaciones compuestas) y return.
// NO se permiten funciones propias, llamadas a funciones/librerías, punteros ni variables globales.
//
// Registros: x5..x27 = variables, x28..x31 = temporales de expresión, x31 = valor de `return`.
// Los arreglos ocupan memoria estática desde la dirección 0.
// RV32I no trae multiplicación ni división: * / % usan rutinas de apoyo (__mul, __div, __rem) que se añaden solo si se usan.

// ===== FASE 1: ANÁLISIS LÉXICO (texto -> tokens) =====
const PALABRAS_C = new Set(['int', 'void', 'if', 'else', 'while', 'for', 'do', 'return', 'break', 'continue']);
const MSG_SIN_FUNCIONES = 'No se permiten llamadas a funciones; escribe todo el código dentro de int main()';
function lex(src) {
  const re = /(\s+|\/\/[^\n]*|\/\*[\s\S]*?\*\/)|(0[xX][0-9a-fA-F]+|\d+)|('(?:\\.|[^\\'])')|([A-Za-z_]\w*)|(<<=|>>=|\+\+|--|\+=|-=|\*=|\/=|%=|&=|\|=|\^=|<<|>>|<=|>=|==|!=|&&|\|\||[-+*\/%&|^~!<>=:(){};\[\],])|(.)/g;
  const tokens = []; let line = 1, m;
  while ((m = re.exec(src))) {
    if (m[1] !== undefined) { line += (m[1].match(/\n/g) || []).length; continue; }
    if (m[2] !== undefined) tokens.push({ k: 'num', v: Number(m[2]) | 0, line });
    else if (m[3] !== undefined) {
      const c = m[3].slice(1, -1), esc = { n: 10, t: 9, r: 13, '0': 0, '\\': 92, "'": 39 };
      tokens.push({ k: 'num', v: c[0] === '\\' ? (esc[c[1]] ?? c.charCodeAt(1)) : c.charCodeAt(0), line });
    } else if (m[4] !== undefined) tokens.push({ k: PALABRAS_C.has(m[4]) ? m[4] : 'id', v: m[4], line });
    else if (m[5] !== undefined) tokens.push({ k: m[5], v: m[5], line });
    else if (m[6] === '"') throw new Error(`Línea ${line}: no se permiten cadenas ni llamadas como printf(...); escribe todo el código dentro de int main()`);
    else if (m[6] === '#') throw new Error(`Línea ${line}: no se permiten #include ni #define; escribe todo el código dentro de int main()`);
    else throw new Error(`Línea ${line}: carácter no válido '${m[6]}'`);
  }
  tokens.push({ k: 'eof', v: 'fin', line });
  return tokens;
}

// ===== FASE 2: ANÁLISIS SINTÁCTICO (tokens -> árbol) =====
function parse(tokens) {
  let p = 0;
  const peek = (d = 0) => tokens[Math.min(p + d, tokens.length - 1)], next = () => tokens[p++];
  const err = m => { throw new Error(`Línea ${peek().line}: ${m}`); };
  const eat = k => peek().k === k ? next() : err(`se esperaba '${k}' y llegó '${peek().v}'`);
  const accept = k => peek().k === k ? next() : null;
  const N = (t, o) => ({ t, line: tokens[Math.max(0, p - 1)].line, ...o });
  const BIN = [['||'], ['&&'], ['|'], ['^'], ['&'], ['==', '!='], ['<', '>', '<=', '>='], ['<<', '>>'], ['+', '-'], ['*', '/', '%']];
  const ASIG = { '+=': '+', '-=': '-', '*=': '*', '/=': '/', '%=': '%', '&=': '&', '|=': '|', '^=': '^', '<<=': '<<', '>>=': '>>' };

  function primario() {
    const t = next();
    if (t.k === 'num') return N('num', { v: t.v });
    if (t.k === 'id') {
      if (peek().k === '(') { p--; err(MSG_SIN_FUNCIONES); }
      return peek().k === '[' ? (next(), N('idx', { name: t.v, i: (() => { const i = expr(); eat(']'); return i; })() })) : N('var', { name: t.v });
    }
    if (t.k === '(') { const e = expr(); eat(')'); return e; }
    p--; err(`expresión no válida cerca de '${t.v}'`);
  }
  function unario() {
    const k = peek().k;
    if (k === '-' || k === '!' || k === '~') { next(); return N('un', { op: k, e: unario() }); }
    if (k === '&' || k === '*') err('No se permiten punteros (* ni & unarios); usa variables y arreglos');
    if (k === '++' || k === '--') err("'++'/'--' solo se admiten como instrucción independiente (por ejemplo i++;)");
    return primario();
  }
  function binario(l) {
    if (l === BIN.length) return unario();
    let a = binario(l + 1);
    while (BIN[l].includes(peek().k)) { const op = next().k; a = N('bin', { op, a, b: binario(l + 1) }); }
    return a;
  }
  const expr = () => binario(0);

  function declaracion() { // int a, b = 2, v[10] = {...};
    eat('int'); const lista = [];
    do {
      if (peek().k === '*') err('No se permiten punteros; usa variables y arreglos');
      const name = eat('id').v;
      if (peek().k === '(') { p--; err(MSG_SIN_FUNCIONES); }
      if (accept('[')) {
        const size = peek().k === ']' ? null : expr(); eat(']');
        let init = null;
        if (accept('=')) { eat('{'); init = []; if (peek().k !== '}') do { if (peek().k === '}') break; init.push(expr()); } while (accept(',')); eat('}'); }
        lista.push(N('declarr', { name, size, init }));
      } else lista.push(N('decl', { name, init: accept('=') ? expr() : null }));
    } while (accept(','));
    return lista.length === 1 ? lista[0] : N('group', { body: lista });
  }
  function simple() { // declaración, asignación o ++/-- (sin ';')
    if (peek().k === 'int') return declaracion();
    if (peek().k === '*' || peek().k === '&') err('No se permiten punteros; usa variables y arreglos');
    if (peek().k === 'id' && peek(1).k === 'id' || /^(char|float|double|long|short|unsigned|signed|struct|union|enum|static|const|typedef)$/.test(peek().v)) err(`solo se admite el tipo int ('${peek().v}' no está soportado)`);
    const lv = peek().k === 'id' ? primario() : err('instrucción no válida (usa una asignación)'), k = peek().k;
    if (lv.t === 'num' || lv.t === 'un' || lv.t === 'bin') err('el lado izquierdo de la asignación no es válido');
    if (k === '++' || k === '--') { next(); return N('assign', { lv, e: N('bin', { op: k[0], a: lv, b: N('num', { v: 1 }) }) }); }
    if (k !== '=' && !(k in ASIG)) err('esta expresión no hace nada (usa una asignación, ++ o --)');
    next(); const rhs = expr();
    return N('assign', { lv, e: k === '=' ? rhs : N('bin', { op: ASIG[k], a: lv, b: rhs }) });
  }
  function bloque() {
    eat('{'); const body = [];
    while (peek().k !== '}' && peek().k !== 'eof') body.push(sentencia());
    eat('}'); return N('block', { body });
  }
  function sentencia() {
    const k = peek().k;
    if (k === '{') return bloque();
    if (k === ';') { next(); return N('empty', {}); }
    if (k === 'if') { next(); eat('('); const c = expr(); eat(')'); const a = sentencia(); return N('if', { c, a, b: accept('else') ? sentencia() : null }); }
    if (k === 'while') { next(); eat('('); const c = expr(); eat(')'); return N('while', { c, body: sentencia() }); }
    if (k === 'do') { next(); const body = sentencia(); eat('while'); eat('('); const c = expr(); eat(')'); eat(';'); return N('dowhile', { c, body }); }
    if (k === 'for') {
      next(); eat('(');
      const i = peek().k === ';' ? null : simple(); eat(';');
      const c = peek().k === ';' ? null : expr(); eat(';');
      const s = peek().k === ')' ? null : simple(); eat(')');
      return N('for', { i, c, s, body: sentencia() });
    }
    if (k === 'return') { next(); const e = peek().k === ';' ? null : expr(); eat(';'); return N('return', { e }); }
    if (k === 'break') { next(); eat(';'); return N('break', {}); }
    if (k === 'continue') { next(); eat(';'); return N('continue', {}); }
    const s = simple(); eat(';'); return s;
  }

  // Programa: exactamente `int main() { ... }`
  const a = peek(), b = peek(1), c = peek(2);
  if (a.k === 'eof') err("El programa debe contener 'int main() { ... }'");
  if (!(a.k === 'int' && b.k === 'id' && b.v === 'main' && c.k === '(')) {
    if (a.k === 'int' || a.k === 'void') err(`${peek(2).k === '(' || peek(1).k === '*' ? MSG_SIN_FUNCIONES : 'No se permiten variables globales; escribe todo el código dentro de int main()'}`);
    err("El programa debe empezar con 'int main()'");
  }
  next(); next(); eat('(');
  if (peek().k === 'void') next();
  if (peek().k !== ')') err("'main' no puede recibir parámetros");
  eat(')');
  const main = bloque();
  if (peek().k !== 'eof') err(`${peek().k === 'int' || peek().k === 'void' ? MSG_SIN_FUNCIONES : 'solo se permite int main()'}`);
  return { t: 'prog', main };
}

// ===== FASE 3: GENERACIÓN DE CÓDIGO RISC-V (árbol -> ensamblador) =====
const PILA_TOPE = 1920;        // pila de las rutinas de apoyo; los arreglos van desde la dirección 0
const RUTINAS_C = {
  __mul: [
    '__mul:                       # x31 = x30 * x31 (32 bits bajos)', '    addi x28, x0, 0',
    '__mul1:', '    beq x31, x0, __mul3', '    andi x29, x31, 1', '    beq x29, x0, __mul2', '    add x28, x28, x30',
    '__mul2:', '    slli x30, x30, 1', '    srli x31, x31, 1', '    beq x0, x0, __mul1',
    '__mul3:', '    addi x31, x28, 0', '    jalr x0, 0(x1)'],
  __div: [
    '__div:                       # x31 = x30 / x31 (con signo, trunca hacia 0)',
    '    addi x2, x2, -20', '    sw x5, 0(x2)', '    sw x6, 4(x2)', '    sw x7, 8(x2)', '    sw x8, 12(x2)', '    sw x9, 16(x2)',
    '    srli x8, x30, 31', '    srli x9, x31, 31', '    xor x8, x8, x9',
    '    bge x30, x0, __div1', '    sub x30, x0, x30',
    '__div1:', '    bge x31, x0, __div2', '    sub x31, x0, x31',
    '__div2:', '    addi x5, x0, 0', '    addi x6, x0, 32',
    '__div3:', '    srli x7, x5, 31', '    slli x5, x5, 1', '    srli x9, x30, 31', '    or x5, x5, x9', '    slli x30, x30, 1',
    '    bne x7, x0, __div4', '    bltu x5, x31, __div5',
    '__div4:', '    sub x5, x5, x31', '    ori x30, x30, 1',
    '__div5:', '    addi x6, x6, -1', '    bne x6, x0, __div3',
    '    addi x31, x30, 0', '    beq x8, x0, __div6', '    sub x31, x0, x31',
    '__div6:', '    lw x5, 0(x2)', '    lw x6, 4(x2)', '    lw x7, 8(x2)', '    lw x8, 12(x2)', '    lw x9, 16(x2)',
    '    addi x2, x2, 20', '    jalr x0, 0(x1)'],
  __rem: [
    '__rem:                       # x31 = x30 % x31 (el signo del resto es el del dividendo)',
    '    addi x2, x2, -20', '    sw x5, 0(x2)', '    sw x6, 4(x2)', '    sw x7, 8(x2)', '    sw x8, 12(x2)', '    sw x9, 16(x2)',
    '    srli x8, x30, 31',
    '    bge x30, x0, __rem1', '    sub x30, x0, x30',
    '__rem1:', '    bge x31, x0, __rem2', '    sub x31, x0, x31',
    '__rem2:', '    addi x5, x0, 0', '    addi x6, x0, 32',
    '__rem3:', '    srli x7, x5, 31', '    slli x5, x5, 1', '    srli x9, x30, 31', '    or x5, x5, x9', '    slli x30, x30, 1',
    '    bne x7, x0, __rem4', '    bltu x5, x31, __rem5',
    '__rem4:', '    sub x5, x5, x31', '    ori x30, x30, 1',
    '__rem5:', '    addi x6, x6, -1', '    bne x6, x0, __rem3',
    '    addi x31, x5, 0', '    beq x8, x0, __rem6', '    sub x31, x0, x31',
    '__rem6:', '    lw x5, 0(x2)', '    lw x6, 4(x2)', '    lw x7, 8(x2)', '    lw x8, 12(x2)', '    lw x9, 16(x2)',
    '    addi x2, x2, 20', '    jalr x0, 0(x1)']
};

function generarRISCV(ast) {
  const fits12 = v => v >= -2048 && v <= 2047;
  const E = (n, m) => { throw new Error(`Línea ${(n && n.line) || '?'}: ${m}`); };
  const TREG = ['x28', 'x29', 'x30', 'x31'];
  const salida = [], emit = s => salida.push('    ' + s), lbl = l => salida.push(l + ':');
  const usadas = new Set(), vars = {}, arrays = {};
  const scopes = [new Map()], bucles = [];
  let nl = 0, nt = 0, nvar = 0, mem = 0;
  const nuevaEt = () => 'L' + nl++;
  const T = n => { if (nt >= 4) E(n, 'Expresión demasiado compleja (faltan registros temporales); divídela en pasos con variables'); return TREG[nt++]; };
  const unico = (tabla, nombre) => { let n = nombre, i = 2; while (n in tabla) n = nombre + '_' + i++; return n; };
  const mv = (d, s) => { if (d !== s) emit(`addi ${d}, ${s}, 0`); };

  // Constante de 32 bits: addi si cabe en 12 bits; si no, lui + addi
  function li(rd, v) {
    v |= 0;
    if (fits12(v)) { emit(`addi ${rd}, x0, ${v}`); return; }
    const lo = (v << 20) >> 20, hi = (((v - lo) | 0) >>> 12) & 0xFFFFF;
    emit(`lui ${rd}, ${hi}`); if (lo) emit(`addi ${rd}, ${rd}, ${lo}`);
  }
  // Plegado de constantes (semántica de enteros de 32 bits)
  function fold(n) {
    if (n.t === 'num') return n.v | 0;
    if (n.t === 'un') { const a = fold(n.e); return a === null ? null : n.op === '-' ? (-a) | 0 : n.op === '!' ? +!a : ~a; }
    if (n.t !== 'bin') return null;
    const a = fold(n.a), b = fold(n.b);
    if (a === null || b === null) return null;
    switch (n.op) {
      case '+': return (a + b) | 0; case '-': return (a - b) | 0; case '*': return Math.imul(a, b);
      case '/': return b === 0 || (a === -2147483648 && b === -1) ? null : Math.trunc(a / b) | 0;
      case '%': return b === 0 || (a === -2147483648 && b === -1) ? null : (a % b) | 0;
      case '&': return a & b; case '|': return a | b; case '^': return a ^ b;
      case '<<': return a << (b & 31); case '>>': return a >> (b & 31);
      case '<': return +(a < b); case '>': return +(a > b); case '<=': return +(a <= b); case '>=': return +(a >= b);
      case '==': return +(a === b); case '!=': return +(a !== b);
      case '&&': return +(!!a && !!b); case '||': return +(!!a || !!b);
    }
    return null;
  }
  const buscar = (n, name) => {
    for (let i = scopes.length - 1; i >= 0; i--) if (scopes[i].has(name)) return scopes[i].get(name);
    E(n, `Variable '${name}' no declarada`);
  };
  const declarar = (n, name, sym) => {
    if (scopes[scopes.length - 1].has(name)) E(n, `'${name}' ya declarado en este bloque`);
    scopes[scopes.length - 1].set(name, sym);
  };

  // Dirección de a[i]: devuelve { b: registro base, off }
  function dir(n) {
    const s = buscar(n, n.name);
    if (s.k !== 'arr') E(n, `'${n.name}' no es un arreglo`);
    const k = fold(n.i);
    if (k !== null) {
      if (k < 0 || k >= s.size) E(n, `Índice ${k} fuera de rango en '${n.name}'`);
      return { b: 'x0', off: s.base + 4 * k };
    }
    const b0 = nt, i = gen(n.i); nt = b0; const t = T(n);
    emit(`slli ${t}, ${i}, 2`);
    return { b: t, off: s.base };
  }

  // Llamada a una rutina de apoyo (__mul, __div, __rem): operandos en x30/x31, resultado en x31
  function rutina(n, nombre, dst) {
    usadas.add(nombre);
    const b0 = nt, a = gen(n.a), b = gen(n.b);
    if (b0 > 0) { emit('addi x2, x2, -16'); for (let k = 0; k < b0; k++) emit(`sw ${TREG[k]}, ${4 * k}(x2)`); }
    if (a === 'x31' && b === 'x30') { mv('x29', 'x31'); mv('x31', 'x30'); mv('x30', 'x29'); }
    else if (b === 'x30') { mv('x31', b); mv('x30', a); }
    else { mv('x30', a); mv('x31', b); }
    emit(`jal x1, ${nombre}`);
    if (b0 > 0) { for (let k = 0; k < b0; k++) emit(`lw ${TREG[k]}, ${4 * k}(x2)`); emit('addi x2, x2, 16'); }
    nt = b0; const d = dst || T(n); mv(d, 'x31');
    return d;
  }

  const CMP = { '<': ['blt', 0, 'bge', 0], '>': ['blt', 1, 'bge', 1], '<=': ['bge', 1, 'blt', 1], '>=': ['bge', 0, 'blt', 0], '==': ['beq', 0, 'bne', 0], '!=': ['bne', 0, 'beq', 0] };
  function saltarSi(n, et, sentido) { // salta a 'et' si (n != 0) == sentido
    const k = fold(n);
    if (k !== null) { if ((k !== 0) === sentido) emit(`beq x0, x0, ${et}`); return; }
    if (n.t === 'un' && n.op === '!') return saltarSi(n.e, et, !sentido);
    if (n.t === 'bin' && (n.op === '&&' || n.op === '||')) {
      const corto = n.op === '||';                        // || salta si cualquiera es verdadero; && si cualquiera es falso
      if (sentido === corto) { saltarSi(n.a, et, sentido); saltarSi(n.b, et, sentido); }
      else { const sk = nuevaEt(); saltarSi(n.a, sk, corto); saltarSi(n.b, et, sentido); lbl(sk); }
      return;
    }
    const b0 = nt;
    if (n.t === 'bin' && n.op in CMP) {
      const a = gen(n.a), b = gen(n.b); nt = b0;
      const [ib, sb, ifa, sf] = CMP[n.op], ins = sentido ? ib : ifa, sw = sentido ? sb : sf;
      emit(`${ins} ${sw ? b : a}, ${sw ? a : b}, ${et}`);
      return;
    }
    const v = gen(n); nt = b0;
    emit(`${sentido ? 'bne' : 'beq'} ${v}, x0, ${et}`);
  }

  // Genera la expresión y devuelve el registro con el resultado; 'dst' es solo una sugerencia de destino
  function gen(n, dst) {
    const k = fold(n);
    if (k !== null) { if (k === 0) return 'x0'; const d = dst || T(n); li(d, k); return d; }
    if (n.t === 'var') {
      const s = buscar(n, n.name);
      if (s.k === 'arr') E(n, `'${n.name}' es un arreglo: usa ${n.name}[i]`);
      return s.reg;
    }
    if (n.t === 'idx') { const b0 = nt, ad = dir(n); nt = b0; const d = dst || T(n); emit(`lw ${d}, ${ad.off}(${ad.b})`); return d; }
    if (n.t === 'un') {
      const b0 = nt, v = gen(n.e); nt = b0; const d = dst || T(n);
      emit(n.op === '-' ? `sub ${d}, x0, ${v}` : n.op === '~' ? `xori ${d}, ${v}, -1` : `sltiu ${d}, ${v}, 1`);
      return d;
    }
    const op = n.op;
    if (op === '&&' || op === '||') {                     // valor 0/1 con cortocircuito
      const d = dst || T(n), Lf = nuevaEt(), Lfin = nuevaEt(), b0 = nt;
      saltarSi(n, Lf, false); nt = b0;
      emit(`addi ${d}, x0, 1`); emit(`beq x0, x0, ${Lfin}`); lbl(Lf); emit(`addi ${d}, x0, 0`); lbl(Lfin);
      return d;
    }
    const cb = fold(n.b), ca = fold(n.a), b0 = nt;
    if (op === '*' && ((cb > 0 && (cb & (cb - 1)) === 0) || (ca > 0 && (ca & (ca - 1)) === 0))) {   // * por potencia de 2 = desplazamiento
      const [x, c] = cb > 0 && (cb & (cb - 1)) === 0 ? [n.a, cb] : [n.b, ca];
      const v = gen(x); nt = b0; const d = dst || T(n); emit(`slli ${d}, ${v}, ${Math.log2(c)}`); return d;
    }
    if (op === '*' || op === '/' || op === '%') return rutina(n, op === '*' ? '__mul' : op === '/' ? '__div' : '__rem', dst);
    // Formas con inmediato cuando el operando derecho es constante
    const IMM = { '+': ['addi', cb], '-': ['addi', -cb], '&': ['andi', cb], '|': ['ori', cb], '^': ['xori', cb], '<': ['slti', cb], '<<': ['slli', cb & 31], '>>': ['srai', cb & 31] };
    if (cb !== null && op in IMM && (op === '<<' || op === '>>' || fits12(IMM[op][1]))) {
      const v = gen(n.a); nt = b0; const d = dst || T(n); emit(`${IMM[op][0]} ${d}, ${v}, ${IMM[op][1]}`); return d;
    }
    const a = gen(n.a), b = gen(n.b); nt = b0; const d = dst || T(n);
    switch (op) {
      case '+': emit(`add ${d}, ${a}, ${b}`); break;
      case '-': emit(`sub ${d}, ${a}, ${b}`); break;
      case '&': emit(`and ${d}, ${a}, ${b}`); break;
      case '|': emit(`or ${d}, ${a}, ${b}`); break;
      case '^': emit(`xor ${d}, ${a}, ${b}`); break;
      case '<<': emit(`sll ${d}, ${a}, ${b}`); break;
      case '>>': emit(`sra ${d}, ${a}, ${b}`); break;
      case '<': emit(`slt ${d}, ${a}, ${b}`); break;
      case '>': emit(`slt ${d}, ${b}, ${a}`); break;
      case '<=': emit(`slt ${d}, ${b}, ${a}`); emit(`xori ${d}, ${d}, 1`); break;
      case '>=': emit(`slt ${d}, ${a}, ${b}`); emit(`xori ${d}, ${d}, 1`); break;
      case '==': emit(`sub ${d}, ${a}, ${b}`); emit(`sltiu ${d}, ${d}, 1`); break;
      case '!=': emit(`sub ${d}, ${a}, ${b}`); emit(`sltu ${d}, x0, ${d}`); break;
      default: E(n, `operador '${op}' no soportado`);
    }
    return d;
  }
  const genEn = (reg, n) => mv(reg, gen(n, reg));

  function sent(n) {
    nt = 0;
    switch (n.t) {
      case 'empty': return;
      case 'block': scopes.push(new Map()); n.body.forEach(sent); scopes.pop(); return;
      case 'group': n.body.forEach(sent); return;
      case 'decl': {
        if (nvar >= 23) E(n, 'Demasiadas variables (máx. 23 declaraciones: registros x5..x27)');
        const s = { k: 'reg', reg: 'x' + (5 + nvar++) };
        if (n.init) genEn(s.reg, n.init);
        declarar(n, n.name, s); vars[unico(vars, n.name)] = s.reg; return;
      }
      case 'declarr': {
        const tam = n.size === null ? (n.init ? n.init.length : E(n, 'falta el tamaño del arreglo')) : fold(n.size);
        if (tam === null || tam <= 0) E(n, 'el tamaño del arreglo debe ser una constante positiva');
        if (n.init && n.init.length > tam) E(n, 'hay más valores que el tamaño del arreglo');
        if (mem + 4 * tam > PILA_TOPE) E(n, `Memoria de datos agotada (máx. ${PILA_TOPE} bytes de arreglos)`);
        const base = mem; mem += 4 * tam;
        declarar(n, n.name, { k: 'arr', base, size: tam }); arrays[unico(arrays, n.name)] = { base, size: tam };
        if (n.init) for (let i = 0; i < tam; i++) { nt = 0; emit(`sw ${i < n.init.length ? gen(n.init[i]) : 'x0'}, ${base + 4 * i}(x0)`); }
        return;
      }
      case 'assign': {
        if (n.lv.t === 'var') {
          const s = buscar(n.lv, n.lv.name);
          if (s.k === 'arr') E(n, `'${n.lv.name}' es un arreglo: asigna a sus elementos (${n.lv.name}[i])`);
          genEn(s.reg, n.e); return;
        }
        const v = gen(n.e), ad = dir(n.lv);
        emit(`sw ${v}, ${ad.off}(${ad.b})`); return;
      }
      case 'if': {
        const Lf = nuevaEt(); saltarSi(n.c, Lf, false); sent(n.a);
        if (n.b) { const Lfin = nuevaEt(); emit(`beq x0, x0, ${Lfin}`); lbl(Lf); sent(n.b); lbl(Lfin); } else lbl(Lf);
        return;
      }
      case 'while': {
        const top = nuevaEt(), fin = nuevaEt();
        lbl(top); saltarSi(n.c, fin, false);
        bucles.push({ brk: fin, cont: top }); sent(n.body); bucles.pop();
        emit(`beq x0, x0, ${top}`); lbl(fin); return;
      }
      case 'dowhile': {
        const top = nuevaEt(), cont = nuevaEt(), fin = nuevaEt();
        lbl(top); bucles.push({ brk: fin, cont }); sent(n.body); bucles.pop();
        lbl(cont); nt = 0; saltarSi(n.c, top, true); lbl(fin); return;
      }
      case 'for': {
        scopes.push(new Map());
        if (n.i) sent(n.i);
        const top = nuevaEt(), cont = nuevaEt(), fin = nuevaEt();
        lbl(top); nt = 0; if (n.c) saltarSi(n.c, fin, false);
        bucles.push({ brk: fin, cont }); sent(n.body); bucles.pop();
        lbl(cont); if (n.s) sent(n.s);
        emit(`beq x0, x0, ${top}`); lbl(fin); scopes.pop(); return;
      }
      case 'break': case 'continue': {
        if (!bucles.length) E(n, `'${n.t}' fuera de un bucle`);
        emit(`beq x0, x0, ${bucles[bucles.length - 1][n.t === 'break' ? 'brk' : 'cont']}`); return;
      }
      case 'return': if (n.e) mv('x31', gen(n.e)); emit('beq x0, x0, fin'); return;
    }
    E(n, `sentencia no soportada: ${n.t}`);
  }

  ast.main.body.forEach(sent);
  if (salida[salida.length - 1] === '    beq x0, x0, fin') salida.pop();   // return al final: no hace falta saltar
  lbl('fin'); emit('beq x0, x0, fin');
  for (const r of ['__mul', '__div', '__rem']) if (usadas.has(r)) salida.push(...RUTINAS_C[r]);
  if (usadas.size) salida.unshift(`    addi x2, x0, ${PILA_TOPE}`);    // pila para las rutinas de apoyo
  return { asm: salida.join('\n'), vars, arrays, memVars: {}, memBytes: mem };
}
