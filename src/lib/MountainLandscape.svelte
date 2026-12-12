<svg width="100%" height="100%" viewBox="0 0 960 390" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
 <rect width="960" height="390" fill="#f7d6ac"/>
 <circle cx="525" cy="111" r="64" fill="#fff2c2"/>
 <g transform="translate(0 100) scale(1 .75)">
  <path fill="#e9a078" d="M0 200 180 180 410 210 520 116 563 143 610 95 730 190 853 77 960 140V390H0Z"/>
  <path fill="#af6b57" d="m404 222 107-70 49 14 64-38 116 72 90-92 56 17 74-70V390H0Z"/>
  <path fill="var(--ridge)" d="m0 192 164-38 128 57 95-20 90 36 98-46 91 37 63-48 99-12 132-94v326H0Z"/>
  <path fill="var(--hills)" d="m0 234 152-48 146 42 114 18 104 10 165-34 115-45 68 2 96-51v262H0Z"/>
  <path fill="var(--water)" d="M0 266h785l-95 18 124 18-166 17 170 71H0Z"/>
  <path fill="#f5d3a2" d="M409 269h260l-157 6zm94 18h119l-70 5zm32 24h172l-98 4z"/>
  <path fill="var(--trees)" d="M0 167q169 23 262 69t292 56L313 317l178 73H0ZM960 222l-130 35-74 33 108 14-170 39-86 47h352Z"/>
  {#each [0,28,55,88,113,151,200,209,222,249,302,330,348,804,829,869,904,920,947] as x, i}
   <path transform={'translate('+x+' '+(x<400 ? 233+x/6 : 306-(x-800)/5)+') scale('+(0.35+i%4*0.17)+')'} fill="var(--trees)" d="M0-142-18-83-9-87-29-52-16-55-39-18-4-27-4 36H4V-27L39-18 16-55 29-52 9-87 18-83Z"/>
  {/each}
 </g>
</svg>

<style>
 svg {
  color-scheme: light;
  --ridge: color-mix(in srgb, var(--fn-accent) 24%, var(--fn-body));
  --hills: color-mix(in srgb, var(--fn-accent) 16%, #42333b);
  --water: color-mix(in srgb, var(--fn-accent) 23%, #f7d6ac);
  --trees: color-mix(in srgb, var(--fn-accent) 6%, var(--fn-ink));
 }
</style>
