// El compilador debe rechazar con un mensaje claro (en español) lo que no soporta o es incorrecto.
const fs = require('fs'), path = require('path');
const A = new Function(fs.readFileSync(path.join(__dirname, '../js/compilador.js'), 'utf8') + ';return {lex,parse,generarRISCV}')();
const compilar = c => A.generarRISCV(A.parse(A.lex(c)));
const casos = [
  ['variable no declarada', 'int main() { x = 1; return 0; }', /no declarada/],
  ['uso de variable no declarada', 'int main() { int a = b + 1; return 0; }', /'b' no declarada/],
  ['llamada a función propia', 'int main() { int a = suma(1, 2); return 0; }', /No se permiten llamadas a funciones; escribe todo el código dentro de int main\(\)/],
  ['llamada a printf', 'int main() { printf("hola"); return 0; }', /no se permiten cadenas ni llamadas como printf/],
  ['llamada como instrucción', 'int main() { foo(); return 0; }', /No se permiten llamadas a funciones/],
  ['función definida fuera de main', 'int f(int a) { return a; } int main() { return 0; }', /No se permiten llamadas a funciones; escribe todo el código dentro de int main\(\)/],
  ['función void fuera de main', 'void f() { } int main() { return 0; }', /No se permiten llamadas a funciones/],
  ['función después de main', 'int main() { return 0; } int f() { return 1; }', /No se permiten llamadas a funciones/],
  ['variable global', 'int g = 3; int main() { return 0; }', /No se permiten variables globales/],
  ['arreglo global', 'int v[4]; int main() { return 0; }', /No se permiten variables globales/],
  ['#include', '#include <stdio.h>\nint main() { return 0; }', /no se permiten #include/],
  ['puntero declarado', 'int main() { int *p; return 0; }', /No se permiten punteros/],
  ['dirección &', 'int main() { int a = 1; int b = &a; return 0; }', /No se permiten punteros/],
  ['desreferencia *', 'int main() { int a = 1; int b = *a; return 0; }', /No se permiten punteros/],
  ['sin main', 'int x;', /main/],
  ['main con parámetros', 'int main(int a) { return 0; }', /parámetros/],
  ['break fuera de bucle', 'int main() { break; return 0; }', /fuera de un bucle/],
  ['continue fuera de bucle', 'int main() { continue; return 0; }', /fuera de un bucle/],
  ['declaración repetida', 'int main() { int a; int a; return 0; }', /ya declarado/],
  ['índice fuera de rango', 'int main() { int a[3]; a[3] = 1; return 0; }', /fuera de rango/],
  ['indexar entero', 'int main() { int x = 1; int y = x[0]; return 0; }', /no es un arreglo/],
  ['x++ dentro de expresión', 'int main() { int x = 0; int y = x++ + 1; return 0; }', /'\+\+'/],
  ['demasiadas variables', 'int main() { ' + Array.from({ length: 24 }, (_, i) => `int v${i} = ${i};`).join(' ') + ' return 0; }', /Demasiadas variables/],
  ['char no soportado', 'int main() { char c = 1; return 0; }', /solo se admite el tipo int/],
  ['asignar a arreglo', 'int main() { int a[2]; int b[2]; a = b; return 0; }', /es un arreglo/],
  ['expresión sin efecto', 'int main() { int a = 1; a + 1; return 0; }', /no hace nada/],
  ['memoria agotada', 'int main() { int a[600]; return 0; }', /Memoria de datos agotada/],
  ['carácter inválido', 'int main() { int a = 1 @ 2; return 0; }', /carácter no válido/],
  ['llave sin cerrar', 'int main() { int a = 1;', /esperaba/],
];
let fallos = 0;
for (const [n, c, re] of casos) {
  let msg = null; try { compilar(c); } catch (e) { msg = e.message; }
  const ok = msg !== null && re.test(msg);
  if (!ok) fallos++;
  console.log((ok ? 'OK    ' : 'FALLA ') + n + '  →  ' + (msg === null ? '(compiló sin error)' : msg));
}
console.log(fallos ? `\n${fallos} fallo(s)` : '\nTodos los errores se detectan con un mensaje claro');
process.exit(fallos ? 1 : 0);
