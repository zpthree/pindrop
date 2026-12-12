import {writable} from 'svelte/store';
import type {ThemeChoice} from '../../src/lib/theme';
import '../../src/lib/theme.css';
import '../../src/lib/app/workspace.css';
import './extension.css';

export const appearance = writable<ThemeChoice>('system');

function apply(value:unknown) {
 const theme = value==='light'||value==='dark' ? value : 'system';
 document.documentElement.dataset.theme=theme;
 appearance.set(theme);
}

export async function initializeTheme(){
 const {theme}=await chrome.storage.local.get('theme');
 apply(theme);
 chrome.storage.onChanged.addListener((changes,area)=>{if(area==='local'&&changes.theme)apply(changes.theme.newValue);});
}
