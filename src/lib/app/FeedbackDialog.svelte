<script lang="ts">
 export let title: string;
 export let onClose: () => void;
 export let wide = false;
 export let lockClose = false;
</script>

<div class="shade">
 <div class="modal" class:wide role="dialog" aria-modal="true" aria-label={title} tabindex="-1">
  <button type="button" class="close secondary" disabled={lockClose} onclick={onClose}>Close</button>
  <h2>{title}</h2>
  <slot />
 </div>
</div>

<style>
 .shade {
  position: fixed;
  inset: 0;
  background: #1f141566;
  z-index: 20;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  backdrop-filter: blur(3px);
 }
 .modal {
  position: relative;
  background: var(--fn-surface);
  border-radius: 16px;
  max-width: 540px;
  width: 100%;
  padding: 32px;
  max-height: 95dvh;
  overflow: auto;
  overscroll-behavior: contain;
  overflow-wrap: anywhere;
 }
 .wide {
  max-width: 680px;
  padding-block: 28px;
  max-height: 92dvh;
  box-shadow: 0 20px 80px #2b121433;
 }
 .modal .close {position:absolute;top:18px;right:18px;padding:5px 10px}
 h2 {margin:0 0 14px;padding-right:70px}
 @media(max-width:700px) {
  .shade {padding:12px}
  .modal {padding:24px 20px}
 }
</style>
