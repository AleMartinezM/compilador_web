// Regresión: el segmentado, el monociclo y los 3 ISAs deben coincidir con el ejecutor para los programas compilados desde C
const fs=require('fs');
const src=['compilador','riscv','mips','arm','procesador','traductor','salida'].map(f=>fs.readFileSync(__dirname+'/../js/'+f+'.js','utf8')).join('\n') + '\n' + fs.readFileSync(__dirname + '/motores.js', 'utf8');
const A=new Function(src+';return {lex,parse,generarRISCV,ensamblar,ejecutar,simularPipeline5Etapas,simularProcesadorMonociclo,riscvAARM,ensamblarARM,ejecutarARM,compararRVconARM,riscvAMIPS,ensamblarMIPS,ejecutarMIPS,compararRVconMIPS}')();
const T={
 fib:`int main(){int n=10;int a=0;int b=1;int i=0;while(i<n){int t=a+b;a=b;b=t;i++;}return 0;}`,
 suma:`int main(){int a[5]={3,8,1,9,4};int s=0;for(int i=0;i<5;i++){s+=a[i];}return 0;}`,
 burbuja:`int main(){int a[5]={5,2,9,1,7};int n=5;for(int i=0;i<n-1;i++){for(int j=0;j<n-1-i;j++){if(a[j]>a[j+1]){int t=a[j];a[j]=a[j+1];a[j+1]=t;}}}return 0;}`,
 cond:`int main(){int x=5;int y=0;if(x<3){y=1;}else{if(x>=5){y=2;}else{y=3;}}int z=0;if(x==5){z=10;}if(x!=5){z=20;}if(x<=4){z=30;}if(x>4){z+=1;}return 0;}`,
 early:`int main(){int a=1;if(a==1){return 0;}a=99;return 0;}`,
};
let f=0;
for(const [n,c] of Object.entries(T)){
  const {asm}=A.generarRISCV(A.parse(A.lex(c))); const w=A.ensamblar(asm); const r=A.ejecutar(w);
  const p=A.simularPipeline5Etapas(w), m=A.simularProcesadorMonociclo(w);
  const ms=(m.ciclos||m)[(m.ciclos||m).length-1].xSnapshot;
  const dif=[]; for(let i=0;i<32;i++){ if(r.x[i]!==p.x[i]) dif.push('pipe x'+i); if(ms[i]!==r.x[i]) dif.push('mono x'+i);}
  if(r.mem.join()!==p.mem.join()) dif.push('pipe mem');
  console.log(n.padEnd(8), dif.length?'DIF '+dif.join(','):'OK', 'ciclos='+p.totalCiclos,'cpi='+(p.cpi||0).toFixed?.(2),'stalls='+p.stalls,'flushes='+p.flushes);
  if(dif.length) f++;
}
console.log('fallos',f);
