const fs = require('fs');
const src = ['compilador','riscv','mips','salida'].map(f => fs.readFileSync(__dirname + `/../js/${f}.js`,'utf8')).join('\n') + '\n' + fs.readFileSync(__dirname + '/motores.js', 'utf8');
const api = new Function(src + '; return {lex,parse,generarRISCV,ensamblar,ejecutar,riscvAMIPS,ensamblarMIPS,ejecutarMIPS,compararRVconMIPS,MAPA_RV_MIPS};')();
module.exports = api;
if (require.main === module) {
const T = {
 fib:`int main(){int n=10;int a=0;int b=1;int i=0;while(i<n){int t=a+b;a=b;b=t;i++;}return 0;}`,
 suma:`int main(){int a[5]={3,8,1,9,4};int s=0;for(int i=0;i<5;i++){s+=a[i];}return 0;}`,
 burbuja:`int main(){int a[5]={5,2,9,1,7};int n=5;for(int i=0;i<n-1;i++){for(int j=0;j<n-1-i;j++){if(a[j]>a[j+1]){int t=a[j];a[j]=a[j+1];a[j+1]=t;}}}return 0;}`,
 ops:`int main(){int a=100;int b=-7;int c=a+b;int d=a-b;int e=a&b;int f=a|b;int g=a^b;int h=a<<3;int i=b>>1;int j=a>>2;
   int k=a<b;int l=a>b;int m=a<=b;int n=a>=b;int o=a==b;int p=a!=b;int q=(a==100);int r=(b!=-7);return 0;}`,
 cond:`int main(){int x=5;int y=0;if(x<3){y=1;}else{if(x>=5){y=2;}else{y=3;}}
   int z=0;if(x==5){z=10;}if(x!=5){z=20;}if(x<=4){z=30;}if(x>4){z+=1;}if(x>=6){z+=100;}return 0;}`,
 neg:`int main(){int a=-2047;int b=2047;int c=a&b;int d=a|1;int e=a^-1;int f=-5;int g=f+f;int h=f<<2;int i=f>>1;int j=-1;j=j^5;return 0;}`,
 arrvar:`int main(){int a[8]={1,2,3,4,5,6,7,8};int b[8]={0};int i=0;while(i<8){b[i]=a[7-i]*1+0;i++;}return 0;}`.replace('*1+0',''),
 anidado:`int main(){int s=0;for(int i=0;i<10;i++){for(int j=0;j<i;j++){s+=i^j;if(s>50){s-=7;}}}int k=((s+1)&(s|3))^(s<<2);return 0;}`,
 vars23:`int main(){int a0=1;int a1=2;int a2=3;int a3=4;int a4=5;int a5=6;int a6=7;int a7=8;int a8=9;int a9=10;int b0=11;int b1=12;int b2=13;int b3=14;int b4=15;int b5=16;int b6=17;int b7=18;int b8=19;int b9=20;int c0=21;int c1=22;int c2=23;c2=a0+a1+a2+a3+a4+a5+a6+a7+a8+a9+b0+b1+b2+b3+b4+b5+b6+b7+b8+b9+c0+c1;return 0;}`,
 early:`int main(){int a=1;if(a==1){return 0;}a=99;return 0;}`,
};
let fallos = 0;
for (const slot of [true,false]) for (const [n,c] of Object.entries(T)) {
  try {
    const { asm } = api.generarRISCV(api.parse(api.lex(c))), w = api.ensamblar(asm), rv = api.ejecutar(w);
    const m = api.riscvAMIPS(asm,{delaySlot:slot}), mw = api.ensamblarMIPS(m), mp = api.ejecutarMIPS(mw,{delaySlot:slot});
    const d = api.compararRVconMIPS(rv, mp);
    console.log(`${slot?'slot ':'sinsl'} ${n.padEnd(8)} RV=${w.length} MIPS=${mw.length} pasosRV=${rv.pasos} pasosMIPS=${mp.pasos}`, d.length? 'DIF '+d.join(' | ') : 'OK');
    if (d.length) fallos++;
  } catch(e){ console.log(n,'ERROR',e.message); fallos++; }
}
console.log('fallos:',fallos);
}
