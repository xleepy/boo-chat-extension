import { css } from 'lit';

export const menuStyles = css`
  :host {
    position: fixed;
    z-index: 10000;
    color: var(--color-text-base, #efeff1);
    font: 14px/1.4 system-ui, sans-serif;
    --surface: var(--color-background-base, #18181b);
    --rail: var(--color-background-alt, #1f1f23);
    --line: var(--color-border-base, #ffffff24);
    --secondary: var(--color-text-alt, #adadb8);
    --focus: var(--color-border-input-focus, #a970ff);
    --active: var(--color-background-button-brand, #772ce8);
    --hover: var(--color-background-interactable-hover, #ffffff20);
  }
  *, *::before, *::after { box-sizing: border-box; }
  .menu {
    display: flex;
    flex-direction: column;
    block-size: min(384px, var(--tcl-menu-space, 384px));
    overflow: hidden;
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: 10px;
    box-shadow: 0 10px 36px #0005;
  }
  header {
    display: flex;
    flex: 0 0 auto;
    align-items: center;
    gap: 8px;
    padding: 9px;
    border-bottom: 1px solid var(--line);
  }
  .search {
    display: flex;
    flex: 1;
    align-items: center;
    gap: 6px;
    min-width: 0;
    padding-inline: 8px;
    border: 1px solid var(--line);
    border-radius: 6px;
    color: var(--secondary);
  }
  .search:focus-within { border-color: var(--focus); box-shadow: 0 0 0 1px var(--focus); }
  .search input {
    min-width: 0;
    width: 100%;
    height: 32px;
    padding: 0;
    border: none;
    outline: none;
    font: inherit;
    color: var(--color-text-base, #efeff1);
    background: transparent;
  }
  .search input::placeholder { color: var(--secondary); }
  svg { width: 20px; height: 20px; flex-shrink: 0; }
  button {
    border: 0;
    border-radius: 5px;
    font: inherit;
    color: inherit;
    background: transparent;
    cursor: pointer;
  }
  button:hover:not(:disabled) { background: var(--hover); }
  button:focus-visible { outline: 2px solid var(--focus); outline-offset: -2px; }
  .close, .source { display: grid; place-items: center; padding: 0; }
  .close { width: 34px; height: 34px; }
  .body {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 50px;
    grid-template-rows: auto minmax(0, 1fr);
    grid-template-areas: 'scopes sources' 'catalog sources';
    flex: 1;
    min-height: 0;
  }
  .body[data-twitch] {
    grid-template-rows: minmax(0, 1fr);
    grid-template-areas: 'catalog sources';
  }
  .sources {
    grid-area: sources;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 5px;
    min-height: 0;
    overflow: auto;
    padding: 7px 4px;
    border-inline-start: 1px solid var(--line);
    background: var(--rail);
  }
  .source { position: relative; width: 40px; height: 40px; flex: 0 0 auto; }
  .source[data-provider="sevenTV"] > svg { width: 24px; height: 24px; }
  .source-avatar { position: relative; display: block; width: 32px; height: 32px; }
  .source-avatar img { display: block; border-radius: 50%; object-fit: cover; }
  .source-badge {
    position: absolute;
    right: -2px;
    bottom: -2px;
    display: grid;
    place-items: center;
    width: 18px;
    height: 18px;
    border: 1px solid currentColor;
    border-radius: 50%;
    color: var(--color-text-base, #efeff1);
    background: var(--surface);
  }
  .source-badge svg { width: 14px; height: 14px; }
  .source[aria-pressed="true"], .source[aria-pressed="true"]:hover {
    border-radius: 9px;
    background: var(--active);
    color: var(--color-text-button-brand, #fff);
  }
  .source[aria-pressed="true"]::before {
    position: absolute;
    inset-inline-start: 3px;
    width: 3px;
    height: 16px;
    border-radius: 3px;
    background: currentColor;
    content: '';
  }
  .source[data-provider="twitch"] { margin-top: 5px; }
  .source[data-provider="twitch"]::after {
    position: absolute;
    inset: -5px 5px auto;
    border-top: 1px solid var(--line);
    content: '';
  }
  .source:disabled { color: var(--secondary); cursor: default; }
  .source:disabled::after {
    position: absolute;
    width: 23px;
    height: 2px;
    background: currentColor;
    rotate: -42deg;
    content: '';
  }
  @media (forced-colors: active) {
    :is(.source, .scope)[aria-pressed="true"] { border: 1px solid Highlight; }
  }
  .scopes {
    grid-area: scopes;
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    padding: 3px 8px;
    border-bottom: 1px solid var(--line);
  }
  .scope { display: flex; align-items: center; gap: 5px; min-height: 29px; padding: 2px 7px; font-size: 12px; }
  .scope svg { width: 16px; height: 16px; }
  .scope[aria-pressed="true"] {
    background: var(--rail);
    box-shadow: inset 0 -2px currentColor;
  }
  .catalog {
    grid-area: catalog;
    overflow: auto;
    overscroll-behavior: contain;
    min-width: 0;
    padding: 8px;
  }
  .body[data-twitch] .catalog { scrollbar-color: auto; }
  .body[data-twitch] .catalog::-webkit-scrollbar { width: 7px; }
  .body[data-twitch] .catalog::-webkit-scrollbar-thumb {
    border: 1px solid transparent;
    border-radius: 7px;
    background: color-mix(in srgb, currentColor 35%, transparent);
    background-clip: padding-box;
  }
  section + section { margin-top: 10px; padding-top: 8px; border-top: 1px solid var(--line); }
  h3 {
    display: flex;
    align-items: center;
    gap: 5px;
    margin: 0 0 6px;
    font-size: 12px;
    font-weight: 700;
    overflow-wrap: anywhere;
  }
  h3 svg { width: 13px; height: 13px; color: var(--secondary); }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(33px, 1fr)); gap: 3px; }
  .emote { position: relative; display: grid; min-width: 0; min-height: 34px; place-items: center; padding: 2px; }
  .emote img { display: block; width: auto; height: auto; max-width: 30px; max-height: 28px; object-fit: contain; }
  .emote:disabled { cursor: default; }
  .emote:disabled img { opacity: 0.56; }
  .emote svg {
    position: absolute;
    inset-inline-end: 2px;
    inset-block-end: 2px;
    width: 12px;
    height: 12px;
    padding: 1px;
    border-radius: 3px;
    background: var(--surface);
  }
  .page-end { block-size: 1px; }
  .empty { margin: 8px 4px; font-size: 13px; color: var(--secondary); }
  .catalog-actions { display: flex; flex-wrap: wrap; gap: 5px; margin-inline: 4px; }
  .catalog-actions button { padding: 5px 8px; background: var(--rail); }
`;
