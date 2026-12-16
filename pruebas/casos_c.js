// [nombre, codigo, cantidad de palabras de out[] a comparar]
// Todos son "puro codigo" dentro de int main(). "int out[N];" va PRIMERO en main (queda en la direccion 0).
module.exports = [
['aritmetica basica', `int main() { int out[8]; int a = 7, b = -3;
 out[0]=a+b; out[1]=a-b; out[2]=a*b; out[3]=a/b; out[4]=a%b; out[5]=(-a)/b; out[6]=(-a)%b; out[7]=a*b*a; return 0; }`, 8],
['constantes grandes', `int main() { int out[6]; int a = 100000, b = 0x12345678, c = -123456789;
 out[0]=a; out[1]=b; out[2]=c; out[3]=a*3+b; out[4]=0xFFFFFFFF; out[5]=b ^ 0x0F0F0F0F; return 0; }`, 6],
['logicos y cortocircuito', `int main() { int out[8]; int a=3, b=0, n=0;
 out[0] = a && b; out[1] = a || b; out[2] = !a; out[3] = !b;
 if (b && a > 0) n = 5; out[4] = n;
 if (a || b) n = n + 2; if (b || a == 3) n = n + 10; out[5] = n; out[6] = (a>2 && b==0) || 0; out[7] = !(a>2 && b==0); return 0; }`, 8],
['do-while break continue', `int main() { int out[4]; int i=0, s=0;
 do { i++; if (i==3) continue; if (i>8) break; s+=i; } while (i<20); out[0]=s; out[1]=i;
 int j, t=0; for (j=0;j<10;j++) { if (j%2) continue; if (j==8) break; t+=j; } out[2]=t; out[3]=j; return 0; }`, 4],
['fibonacci', `int main() { int out[10]; int a=0, b=1, i, t;
 for (i=0;i<10;i++) { out[i]=a; t=a+b; a=b; b=t; } return 0; }`, 10],
['suma de arreglo', `int main() { int out[2]; int v[6] = {4,8,15,16,23,42}; int i, s=0;
 for (i=0;i<6;i++) s += v[i]; out[0]=s; out[1]=s/6; return 0; }`, 2],
['burbuja', `int main() { int out[10]; int v[8] = {9,4,7,1,8,2,6,3}; int i,j,t;
 for (i=0;i<7;i++) for (j=0;j<7-i;j++) if (v[j]>v[j+1]) { t=v[j]; v[j]=v[j+1]; v[j+1]=t; }
 for (i=0;i<8;i++) out[i]=v[i]; out[8]=v[0]*v[7]; out[9]=v[7]%v[3]; return 0; }`, 10],
['busqueda binaria', `int main() { int out[3]; int v[8] = {1,3,5,7,9,11,13,15}; int k, lo, hi, m, r;
 for (k=0;k<3;k++) { int x = 3 + 6*k; lo=0; hi=7; r=-1;
  while (lo<=hi) { m=(lo+hi)/2; if (v[m]==x) { r=m; break; } if (v[m]<x) lo=m+1; else hi=m-1; }
  out[k]=r; } return 0; }`, 3],
['mcd y primos', `int main() { int out[8]; int a=84, b=36, t;
 while (b != 0) { t = a % b; a = b; b = t; } out[0]=a;
 int n, d, cuenta=0, ult=0;
 for (n=2; n<60; n++) { d=2; int primo=1; do { if (n % d == 0) { primo=0; break; } d++; } while (d*d <= n); if (primo) { cuenta++; ult=n; } }
 out[1]=cuenta; out[2]=ult; out[3]=1000000/7; out[4]=-1000000%7; out[5]=65536*65536+5; out[6]=0x7FFFFFFF+1; out[7]=-2147483647-1; return 0; }`, 8],
['bits y desplazamientos', `int main() { int out[8]; int a=0x0F0F, b=5;
 out[0]=a&0xFF; out[1]=a|0xF000; out[2]=a^0xFFFF; out[3]=~a; out[4]=a<<b; out[5]=-256>>4; out[6]=a>>b; out[7]=(a<<28)>>28; return 0; }`, 8],
['comparaciones', `int main() { int out[8]; int a=-5, b=3;
 out[0]=a<b; out[1]=a>b; out[2]=a<=a; out[3]=a>=b; out[4]=a==b; out[5]=a!=b; out[6]=(a<b)+(b<a)*2; out[7]=a<-4; return 0; }`, 8],
['asignaciones compuestas', `int main() { int out[8]; int a=10;
 a+=5; out[0]=a; a-=3; out[1]=a; a*=4; out[2]=a; a/=5; out[3]=a; a%=7; out[4]=a; a<<=3; out[5]=a; a>>=1; out[6]=a; a^=0xFF; a|=1; a&=0x7F; out[7]=a; return 0; }`, 8],
['arreglo con indices variables', `int main() { int out[6]; int m[6] = {0,0,0,0,0,0}; int i, k=2;
 for (i=0;i<6;i++) m[i] = i*i; m[k+1] += 100; m[m[1]] = 77; for (i=0;i<6;i++) out[i]=m[i]; return 0; }`, 6],
['if else anidado', `int main() { int out[6]; int i;
 for (i=0;i<6;i++) { if (i<2) out[i]=1; else if (i<4) { if (i==2) out[i]=2; else out[i]=3; } else out[i]=i*10; } return 0; }`, 6],
['muchas variables (ARM spill)', `int main() { int out[4]; int a=1,b=2,c=3,d=4,e=5,f=6,g=7,h=8,i=9,j=10,k=11,l=12,m=13,n=14,o=15,p=16;
 out[0]=a+b+c+d+e+f+g+h; out[1]=i*j+k*l; out[2]=m+n+o+p; out[3]=a*p-b*o+c*n-d*m; return 0; }`, 4],
['expresion profunda', `int main() { int out[3]; int a=2,b=3,c=4,d=5;
 out[0]=((a+b)*(c+d))-((a-b)*(c-d))+(a*b)%(c+d); out[1]=(a+(b+(c+(d+(a+b))))); out[2]=a*b+c*d*(a+b)*(c-d); return 0; }`, 3],
['while con return', `int main() { int out[2]; int i=0, s=0;
 while (1) { s += i; i++; if (i > 10) { out[0]=s; out[1]=i; return 0; } } return 0; }`, 2],
];
