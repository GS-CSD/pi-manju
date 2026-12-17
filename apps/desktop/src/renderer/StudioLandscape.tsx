import { memo } from 'react';

// A fixed seed keeps the landscape and its reflection still on React rerenders.
export const StudioLandscape = memo(function StudioLandscape() {
  let seed = 107;
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const ridge = (points: number[][], roughness: number) => {
    const line = points.slice(1).map(([x,y],i) => {
      const [from,top] = points[i];
      const count = Math.ceil((x-from)/4);
      return Array.from({length:count},(_,j) => {
        const t = (j+1)/count;
        return 'L'+Math.round(from+(x-from)*t)+' '+Math.round(top+(y-top)*t+(random()-.5)*roughness);
      }).join('');
    });
    return 'M'+points[0].join(' ')+line.join('')+'V700H0Z';
  };
  const pines = (x:number,y:number,count:number,spread:number,scale:number,slope:number) =>
    Array.from({length:count},(_,i)=>{
      const dx=random()*spread, size=(.24+random()*.86)*scale;
      return <use key={i} href="#studio-pine" transform={`translate(${x+dx} ${y+dx*slope}) scale(${size})`}/>;
    });
  return <svg className="launch-landscape" viewBox="0 0 1440 760" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <defs>
      <linearGradient id="studio-sky" x2="0" y2="1">
        <stop stopColor="#0c222c"/><stop offset=".39" stopColor="#427076"/><stop offset=".64" stopColor="#f0b48c"/><stop offset="1" stopColor="#f9d298"/>
      </linearGradient>
      <radialGradient id="studio-haze">
        <stop stopColor="#ffbe8a" stopOpacity=".75"/><stop offset="1" stopColor="#f4b483" stopOpacity="0"/>
      </radialGradient>
      <linearGradient id="studio-light" x2="0" y2="1">
        <stop stopColor="#fff1c4"/><stop offset="1" stopColor="#ff936c"/>
      </linearGradient>
      <linearGradient id="studio-sea" x2="0" y2="1">
        <stop stopColor="#b6b8a0"/><stop offset=".26" stopColor="#5d9092"/><stop offset="1" stopColor="#102e39"/>
      </linearGradient>
      <linearGradient id="studio-shade"><stop stopColor="#0b1115"/><stop offset=".23" stopColor="#0b1115" stopOpacity=".96"/><stop offset=".58" stopColor="#0b1115" stopOpacity="0"/></linearGradient>
      <linearGradient id="studio-bottom" x2="0" y2="1"><stop stopColor="#0b1115" stopOpacity="0"/><stop offset="1" stopColor="#0b1115"/></linearGradient>
      <path id="studio-pine" d="M0 -85L-4 -66L-2 -68L-8 -53L-4 -56L-12 -39L-5 -42L-15 -26L-8 -29L-17 -12L-1 -16L-1 2H2L2 -16L16 -12L9 -24L15 -23L5 -40L11 -36L5 -54L9 -50L3 -67L5 -65Z"/>
      <filter id="studio-grain"><feTurbulence type="fractalNoise" baseFrequency=".66" numOctaves="3" stitchTiles="stitch"/></filter>
      <clipPath id="studio-water"><rect y="495" width="1440" height="265"/></clipPath>
    </defs>
    <rect width="1440" height="760" fill="url(#studio-sky)"/>
    <ellipse cx="1030" cy="415" rx="590" ry="387" fill="url(#studio-haze)"/>
    {Array.from({length:150},(_,i)=><circle key={i} cx={random()*1440} cy={random()*290} r={.3+random()*.85} fill="#fffadf" opacity={random()*.65}/>)}
    <circle cx="1042" cy="302" r="148" fill="url(#studio-light)"/>
    <g fill="none" stroke="#fff5d4" opacity=".34">
      <circle cx="1042" cy="302" r="166" strokeWidth=".7"/>
      <path d="M608 434Q766 400 1039 290T1470 75" strokeWidth=".8"/>
    </g>
    <circle cx="1252" cy="195" r="3" fill="#fff7de"/>
    <g fill="#ffe4c4" opacity=".43">
      <path d="M650 253l128 -7 50 1 29 -3 117 5 -76 4 -134 3zM1098 336l111 -12 92 3 92 -6 95 9 -177 3 -102 6z"/>
      <path d="M689 326l155 -11 54 4 110 -1 33 4 -166 3 -51 5zM1154 218l121 -8 16 1 78 -6 -58 8z"/>
    </g>
    <path fill="#ad897a" d={ridge([[0,350],[530,340],[689,377],[820,301],[894,363],[936,345],[1007,392],[1064,374],[1102,384],[1232,290],[1262,311],[1350,244],[1440,274]],9)}/>
    <path fill="#7b7977" d={ridge([[0,320],[552,312],[691,348],[771,336],[914,414],[982,391],[1064,426],[1227,340],[1250,342],[1354,283],[1440,281]],7)}/>
    <path fill="#49676b" d={ridge([[0,340],[520,245],[630,280],[724,357],[774,365],[822,400],[871,409],[944,449],[1033,463],[1090,450],[1180,409],[1240,397],[1357,306],[1440,300]],6)}/>
    <path fill="#345459" d={ridge([[0,390],[520,339],[594,343],[713,407],[816,430],[952,483],[1089,485],[1200,450],[1251,414],[1345,387],[1440,317]],6)}/>
    <rect y="495" width="1440" height="265" fill="url(#studio-sea)"/>
    <g clipPath="url(#studio-water)">
      {Array.from({length:350},(_,i)=>{
        const y=random()*235,x=1042+(random()-.5)*(85+y*.85);
        return <path key={i} d={`M${x} ${495+y}h${random()*37+2}`} stroke="#ffdbad" strokeWidth={random()*2+.5} opacity={random()*.68}/>;
      })}
      {Array.from({length:260},(_,i)=><path key={i} d={`M${random()*1440} ${495+random()*265}h${random()*95}`} stroke="#15333b" opacity={random()*.45}/>)}
    </g>
    <g fill="#1b3e44"><path d="M0 307L590 369 686 422 781 449 907 497 862 502 684 504 0 581ZM1440 306L1324 384 1277 428 1190 468 1141 482 1099 499 1247 513 1440 507Z"/>
      {pines(592,375,135,282,.31,.416)}{pines(1150,482,130,260,.34,-.49)}
    </g>
    <g fill="#10292f"><path d="M0 408L601 461 747 513 877 542 904 553 736 562 0 689ZM1440 401L1305 483 1230 498 1160 533 1136 541 1245 549 1440 563Z"/>
      {pines(610,476,98,225,.56,.32)}{pines(1210,514,100,230,.63,-.31)}
    </g>
    <g fill="#0b1b21"><path d="M0 497L465 458 757 575 869 592 917 617 953 627 921 642 885 650 827 693 765 760H0ZM1440 472L1324 557 1300 598 1189 667 1113 760H1440Z"/>
      {pines(576,520,90,220,1.11,.38)}{pines(1233,650,100,220,1.34,-.62)}
      <use href="#studio-pine" transform="translate(1375 609) scale(2.45)"/><use href="#studio-pine" transform="translate(681 593) scale(1.82)"/>
    </g>
    <g transform="translate(872 595)">
      <path fill="#102028" d="M-7 2l4 -32h9L10 3H5L1 -17 -2 2Z"/><circle cy="-49" r="5.5" fill="#13202a"/>
      <path fill="#ff7747" d="M-6 -44Q0 -48 7 -43L13 -21 8 -19 6 -29 7 -19 -9 -19 -7 -29 -11 -23 -14 -25Z"/>
      <path fill="#a3422e" d="M-6 -41h10l3 16H-6Z"/><path fill="#ffaf66" d="M-7 -44l-15 -2 -11 5 13 -2 15 4Z"/>
    </g>
    <g stroke="#293e42" fill="none" strokeWidth="2" strokeLinecap="round">
      <path d="M973 265q8 0 12 6q4 -7 13 -9M1004 248q6 0 9 4q3 -5 8 -6M961 239q5 0 7 4q3 -4 8 -4"/>
    </g>
    <rect width="1440" height="760" filter="url(#studio-grain)" opacity=".115" style={{mixBlendMode:'soft-light'}}/>
    <rect width="1440" height="760" fill="url(#studio-shade)"/>
    <rect y="595" width="1440" height="165" fill="url(#studio-bottom)"/>
  </svg>;
});
