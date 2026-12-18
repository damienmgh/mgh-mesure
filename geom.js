// Géométrie : homographie DLT normalisée, cercles, angles. Compatible navigateur et Node.
(function(root){
const G={};
function solve(A,b){ // Gauss avec pivot partiel, A n×n
  const n=b.length; A=A.map((r,i)=>r.concat([b[i]]));
  for(let c=0;c<n;c++){let p=c;for(let r=c+1;r<n;r++)if(Math.abs(A[r][c])>Math.abs(A[p][c]))p=r;
    [A[c],A[p]]=[A[p],A[c]]; if(Math.abs(A[c][c])<1e-12) return null;
    for(let r=0;r<n;r++){if(r===c)continue;const f=A[r][c]/A[c][c];for(let k=c;k<=n;k++)A[r][k]-=f*A[c][k];}}
  return A.map((r,i)=>r[n]/r[i]);
}
G.solve=solve;
function normT(pts){let mx=0,my=0;pts.forEach(p=>{mx+=p[0];my+=p[1]});mx/=pts.length;my/=pts.length;
  let d=0;pts.forEach(p=>d+=Math.hypot(p[0]-mx,p[1]-my));d/=pts.length;const s=Math.SQRT2/(d||1);
  return [[s,0,-s*mx],[0,s,-s*my],[0,0,1]];}
const mul=(A,B)=>A.map((r,i)=>B[0].map((_,j)=>r[0]*B[0][j]+r[1]*B[1][j]+r[2]*B[2][j]));
function inv3(m){const[a,b,c]=m[0],[d,e,f]=m[1],[g,h,i]=m[2];const A=e*i-f*h,B=-(d*i-f*g),C=d*h-e*g;const det=a*A+b*B+c*C;
  return [[A/det,-(b*i-c*h)/det,(b*f-c*e)/det],[B/det,(a*i-c*g)/det,-(a*f-c*d)/det],[C/det,-(a*h-b*g)/det,(a*e-b*d)/det]];}
G.inv3=inv3; G.mul=mul;
G.apply=(H,p)=>{const w=H[2][0]*p[0]+H[2][1]*p[1]+H[2][2];return [(H[0][0]*p[0]+H[0][1]*p[1]+H[0][2])/w,(H[1][0]*p[0]+H[1][1]*p[1]+H[1][2])/w];};
// Homographie src->dst par moindres carrés (h33=1), points normalisés
G.homography=function(src,dst){
  const Ts=normT(src),Td=normT(dst);
  const s=src.map(p=>G.apply(Ts,p)),d=dst.map(p=>G.apply(Td,p));
  const N=Array.from({length:8},()=>Array(8).fill(0)),v=Array(8).fill(0);
  for(let k=0;k<s.length;k++){const[x,y]=s[k],[u,w]=d[k];
    const rows=[[x,y,1,0,0,0,-u*x,-u*y,u],[0,0,0,x,y,1,-w*x,-w*y,w]];
    for(const r of rows){for(let i=0;i<8;i++){v[i]+=r[i]*r[8];for(let j=0;j<8;j++)N[i][j]+=r[i]*r[j];}}}
  const h=solve(N,v); if(!h) return null;
  const Hn=[[h[0],h[1],h[2]],[h[3],h[4],h[5]],[h[6],h[7],1]];
  let H=mul(inv3(Td),mul(Hn,Ts)); const k=H[2][2]; H=H.map(r=>r.map(x=>x/k)); return H;
};
G.dist=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
G.circle3=function(a,b,c){const d=2*(a[0]*(b[1]-c[1])+b[0]*(c[1]-a[1])+c[0]*(a[1]-b[1]));if(Math.abs(d)<1e-9)return null;
  const s=p=>p[0]*p[0]+p[1]*p[1];
  const ux=(s(a)*(b[1]-c[1])+s(b)*(c[1]-a[1])+s(c)*(a[1]-b[1]))/d,uy=(s(a)*(c[0]-b[0])+s(b)*(a[0]-c[0])+s(c)*(b[0]-a[0]))/d;
  return {c:[ux,uy],r:Math.hypot(a[0]-ux,a[1]-uy)};};
// Cercle aux moindres carrés (Kåsa) pour n>=3 points
G.circleFit=function(P){if(P.length===3)return G.circle3(...P);
  const N=[[0,0,0],[0,0,0],[0,0,0]],v=[0,0,0];
  for(const[x,y]of P){const r=[x,y,1],z=-(x*x+y*y);for(let i=0;i<3;i++){v[i]+=r[i]*z;for(let j=0;j<3;j++)N[i][j]+=r[i]*r[j];}}
  const s=solve(N,v);if(!s)return null;const cx=-s[0]/2,cy=-s[1]/2;return {c:[cx,cy],r:Math.sqrt(cx*cx+cy*cy-s[2])};};
G.angle=function(a,v,b){const a1=Math.atan2(a[1]-v[1],a[0]-v[0]),a2=Math.atan2(b[1]-v[1],b[0]-v[0]);let d=Math.abs(a1-a2)*180/Math.PI;if(d>180)d=360-d;return d;};
// Modules normalisés DIN 780 série 1 et 2
G.MODULES=[0.5,0.6,0.7,0.8,0.9,1,1.125,1.25,1.375,1.5,1.75,2,2.25,2.5,2.75,3,3.5,4,4.5,5,5.5,6,7,8,9,10,11,12,14,16,18,20,22,25,28,32,36,40,45,50];
G.nearestModule=m=>G.MODULES.reduce((p,c)=>Math.abs(c-m)<Math.abs(p-m)?c:p);
if(typeof module!=='undefined')module.exports=G; else root.G=G;
})(this);
