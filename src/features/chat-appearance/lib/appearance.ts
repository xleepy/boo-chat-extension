import type { Settings } from '@/entities/settings';

export function applyAppearance(settings: Settings): void {
  const { classList, style } = document.documentElement;
  const flags = {
    'tcl-preview-blur': settings.blurPreviews,
    'tcl-preview-zoom': settings.zoomPreviews,
    'tcl-chat-width': settings.chatWidth > 0,
    'tcl-chat-left': settings.chatSide === 'left',
    'tcl-chat-reversed': settings.reverseChat,
    'tcl-chat-striped': settings.stripeChat,
    'tcl-no-name-colors': !settings.showNameColors,
    'tcl-no-badges': !settings.showBadges,
    'tcl-no-replies': !settings.showReplies,
    'tcl-no-pin': !settings.showPinned,
    'tcl-no-community': !settings.showCommunity,
    'tcl-no-vod-times': !settings.showVodTimestamps,
    'tcl-dim-deleted': settings.dimDeleted,
    'tcl-custom-font': Boolean(settings.fontFamily),
    'tcl-custom-font-size': settings.fontSize > 0,
  };
  for (const [name, enabled] of Object.entries(flags)) classList.toggle(name, enabled);

  style.setProperty('--tcl-emote-scale', String(settings.emoteScale));
  style.setProperty('--tcl-emote-margin', settings.emoteMargin + 'rem');
  style.setProperty('--tcl-tooltip-scale', String(1 + settings.tooltipScale));
  style.setProperty('--tcl-image-width', settings.imageWidth + 'px');
  style.setProperty('--tcl-image-height', settings.imageHeight + 'px');
  style.setProperty('--tcl-highlight', settings.highlightColor);
  style.setProperty('--tcl-highlight-opacity', settings.highlightOpacity + '%');
  style.setProperty('--tcl-chat-width', Math.max(220, settings.chatWidth) + 'px');
  style.setProperty('--tcl-font-size', Math.max(8, settings.fontSize) + 'px');
  if (settings.fontFamily) {
    const generic = /^(system-ui|serif|sans-serif|monospace|cursive|fantasy)$/i.test(
      settings.fontFamily,
    );
    style.setProperty(
      '--tcl-font',
      generic ? settings.fontFamily : '"' + settings.fontFamily + '", sans-serif',
    );
  } else {
    style.removeProperty('--tcl-font');
  }
  if (settings.stripeColor) style.setProperty('--tcl-stripe', settings.stripeColor);
  else style.removeProperty('--tcl-stripe');
}
