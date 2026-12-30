<script lang="ts">
 import { accentContrastColor, resolveAvatarColor } from './branding.ts';

 export let user: {
  _id?: string;
  name?: string;
  firstName?: string;
  lastName?: string;
  username?: string;
  email?: string;
  guest?: boolean;
  avatarUrl?: string | null;
  avatarColor?: string | null;
 } | null | undefined = null;
 export let size = 32;
 export let shape: 'circle' | 'rounded' = 'circle';
 export let alt = '';

 let failedUrl = '';

 $: fullName = [user?.firstName, user?.lastName].filter(Boolean).join(' ').trim();
 $: label = (user?.name || fullName || (user?.guest ? 'Guest' : '') || user?.username || user?.email || '?').trim();
 $: initial = label[0]?.toUpperCase() || '?';
 $: src = user?.avatarUrl && user.avatarUrl !== failedUrl ? user.avatarUrl : '';
 $: avatarBg = resolveAvatarColor(user);
 $: avatarFg = avatarBg ? accentContrastColor(avatarBg) : null;
</script>

<span
 class="user-avatar"
 class:rounded={shape === 'rounded'}
 class:has-image={Boolean(src)}
 style:--avatar-size={`${size}px`}
 style:--avatar-bg={avatarBg ?? undefined}
 style:--avatar-fg={avatarFg ?? undefined}
 aria-hidden={alt ? undefined : 'true'}
 role={alt && !src ? 'img' : undefined}
 aria-label={alt && !src ? alt : undefined}
>
 {#if src}
  <img
   {src}
   {alt}
   loading="lazy"
   decoding="async"
   onerror={() => {
    failedUrl = user?.avatarUrl || '';
   }}
  />
 {:else}
  <span class="user-avatar-initial">{initial}</span>
 {/if}
</span>

<style>
 .user-avatar {
  display: inline-grid;
  place-items: center;
  width: var(--avatar-size, 32px);
  height: var(--avatar-size, 32px);
  border-radius: 50%;
  overflow: hidden;
  flex-shrink: 0;
  background: var(--avatar-bg, var(--fn-accent));
  color: var(--avatar-fg, var(--fn-accent-contrast, #ffffff));
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--fn-ink) 12%, transparent);
  font-size: max(10px, calc(var(--avatar-size, 32px) * 0.42));
  font-weight: 700;
  line-height: 1;
  user-select: none;
  vertical-align: middle;
 }

 .user-avatar.rounded {
  border-radius: 8px;
 }

 .user-avatar.has-image {
  background: var(--fn-canvas);
  box-shadow: none;
 }

 .user-avatar img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
 }

 .user-avatar-initial {
  display: block;
  line-height: 1;
 }
</style>
