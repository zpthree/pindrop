<script lang="ts">
 import BrowserToolbar from './BrowserToolbar.svelte';
 import BrandMark from '#lib/BrandMark.svelte';
 import MountainLandscape from '#lib/MountainLandscape.svelte';
</script>

<div class="preview" role="img" aria-label="The pindrop Chrome extension selecting the “Explore the trails” headline on a hiking website.">
 <BrowserToolbar url="ridge.example/trails" extension />
 <div class="view">
  <MountainLandscape />
  <div class="ridge">
   <svg viewBox="0 0 24 20"><path fill="currentColor" d="M0 20 12 0l12 20h-6L12 9l-6 11Z"/></svg>
   RIDGE
  </div>
  <div class="selection">
   Explore<br />the trails.
   <i></i><i></i><i></i><i></i>
   <svg class="cursor" viewBox="0 0 34 37">
    <path stroke="#fff" stroke-width="2.7" fill="#1e1b1a" stroke-linejoin="round" d="M3 2l26 16-11 3-8 11Z"/>
   </svg>
  </div>
  <div class="toolbar">
   <div class="toolbar-title">
    <span><BrandMark /></span>
    <svg class="icon" viewBox="0 0 24 24"><path d="M3 7h18M3 17h18M8 4v6M16 14v6"/></svg>
    <svg class="icon" viewBox="0 0 24 24"><path d="M5 5l14 14M5 19 19 5"/></svg>
   </div>
   <div class="tools"><span>Drop pin</span><span>Show pins</span></div>
  </div>
 </div>
</div>

<style>
 .ridge,.toolbar-title,.tools {display:flex;align-items:center}
 .icon {width:1.27em;height:1.27em;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
 .view {position:relative;height:51.2cqw;color:#342434;color-scheme:light}
 .view :global(.mountain-landscape) {
  display:block;
  --ridge:#9f4e48;
  --hills:#683744;
  --water:#f39b74;
  --trees:#302731;
 }
 .ridge {position:absolute;top:10%;left:8%;gap:.48em;font-size:2.36cqw;font-weight:790;line-height:1;letter-spacing:.152em}
 .ridge svg {width:1.4em}
 .selection {
  position:absolute;
  top:21%;
  left:6%;
  padding:.15em .22em .19em;
  font-size:7.95cqw;
  font-weight:675;
  line-height:.94;
  letter-spacing:-.064em;
  background:#ff413619;
  border:1.5px dashed #ed3e2c;
 }
 .selection i {
  position:absolute;
  top:0;
  left:0;
  width:1.3cqw;
  aspect-ratio:1;
  border-radius:50%;
  border:1px solid #ed3e2c;
  background:#fff;
  transform:translate(-50%,-50%);
 }
 .selection i:nth-of-type(even) {left:100%}
 .selection i:nth-of-type(n+3) {top:100%}
 .cursor {position:absolute;left:100%;top:100%;width:6.3cqw;filter:drop-shadow(0 .55cqw .4cqw #281e295e)}
 .toolbar {
  --fn-accent:#ff5545;
  position:absolute;
  top:4.5%;
  right:3.3%;
  width:36%;
  box-sizing:border-box;
  border-radius:1.5cqw;
  background:#29282b;
  color:#fff;
  padding:1.7cqw;
  box-shadow:0 .5em 1em #23182036;
  font-size:2.26cqw;
  font-weight:530;
  line-height:1.3;
  letter-spacing:-.01em;
 }
 .toolbar-title {gap:.5em}
 .toolbar-title>span {font-size:1.4em;margin-right:auto;line-height:1}
 .tools {margin-top:.76em;text-align:center}
 .tools span {flex:1;padding:.48em .2em;border-radius:.42em}
 .tools span:first-child {background:#ffffff22}
</style>
