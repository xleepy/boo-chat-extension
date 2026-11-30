# Boo Chat Extension Privacy Policy

## Scope

This policy describes how Boo Chat Extension handles data to provide emotes, image previews, and chat controls on Twitch.

## Chat and settings

On Twitch, the extension reads chat content displayed on your device, including chat text, links, display names, badges, and information about the current channel. It uses the text you enter in the chat composer to suggest emotes. These features run locally. The extension keeps text from previously visible chat messages in memory while that chat page is open so it can optionally display the text after a message is removed. If you use the copy button, the selected text is copied to your device’s clipboard.

The extension stores preferences, filter rules you enter, recently used emote identifiers and names, and the origins you allow for previews in your Chrome profile. If you already have supported legacy preferences on Twitch, the extension keeps a proposal in browser-session memory for you to review on its Chrome options page. The extension imports those preferences once after you confirm. Chrome retains the saved settings until you change them, clear the extension’s data, or remove the extension. You can forget an allowed preview site from the Links tab.

## External requests

The extension requests public emote catalogs and images from 7TV and, if enabled, BetterTTV. A channel catalog request includes the public Twitch channel ID. Twitch can also serve native emote images and the public channel avatar. These HTTPS requests let the extension show the emotes and their source. Catalog providers and CDNs receive the requests under their own privacy practices.

An image from a new site is requested after you select Show once or Remember site. A previously allowed site can serve later previews as they become visible. Image hosts receive the requested HTTPS URL and the network information ordinarily needed to serve the image. Preview fetches omit cookies, reject redirects, and omit the page referrer. The extension keeps the resulting preview in the open page. Removing a site from the allowed list revokes the stored permission.

## Developer access

The extension has no account, developer-operated collection endpoint, or analytics. Chat messages, composer text, filter rules, and recent emote history are processed on the device and are not sent to the developer. The extension uses the described information to provide its Twitch chat features. It does not sell data or use it for advertising or credit decisions. Use of information received from Google APIs follows the Chrome Web Store User Data Policy, including its Limited Use requirements.

## Questions

For support or privacy questions about the extension, contact the project through its GitHub Issues page.
<https://github.com/xleepy/boo-chat-extension/issues>
