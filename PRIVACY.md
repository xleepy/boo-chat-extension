# Boo Chat Extension Privacy Policy

## Scope

This policy describes how Boo Chat Extension handles data to provide emotes, image previews, and chat controls on Twitch.

## Chat and settings

On Twitch, the extension reads chat content displayed on your device, including chat text, links, display names, badges, and information about the current channel. It uses the text you enter in the chat composer to suggest emotes. These features run locally. The extension keeps text from previously visible chat messages in memory while that chat page is open so it can optionally display the text after a message is removed. If you use the copy button, the selected text is copied to your device’s clipboard.

The extension stores preferences, filter rules you enter, recently used emote identifiers and names, and the sites you allow for preview header checks, image previews, automatic link checks, or background preview access in your Chrome profile. If you already have supported legacy preferences on Twitch, the extension keeps a proposal in browser-session memory for you to review on its Chrome options page. The extension imports those preferences once after you confirm. Chrome retains the saved settings until you change them, clear the extension’s data, or remove the extension. In the Links tab, expand a site to manage its preview rules or choose **Forget** to revoke all its preview permissions.

## External requests

The extension requests public emote catalogs and images from the providers you enable in the Emotes tab. 7TV, BetterTTV, and FrankerFaceZ are enabled by default. A channel catalog request includes the public Twitch channel ID. Twitch can also serve native emote images and the public channel avatar. These HTTPS requests let the extension show the emotes and their source. Catalog providers and CDNs receive the requests under their own privacy practices.

While a channel chat is open, Boo can keep secure WebSocket connections to enabled providers for live emote updates. It sends the public Twitch channel ID as `twitch:<channelId>` to BetterTTV (`wss://sockets.betterttv.net/ws`). It subscribes to 7TV (`wss://events.7tv.io/v3`) using the channel's 7TV emote set ID, 7TV user ID, or both, when available. These subscription messages contain no chat or composer text. Boo can reconnect after a disconnect. Leaving the chat or disabling a provider ends its subscription.

A visible link recognized as an image by its URL can show its own preview prompt without contacting the site. **Show once** authorizes downloading the selected image. **Always show images from** authorizes automatic previews for links recognized by URL that load an image from the named origin. The prompt can name an image host that differs from the host in the original chat link.

Adding a new HTTPS site in the Links tab enables **Ask** for links without a file extension. When one of these links becomes visible and its URL does not identify an image, the extension sends a HEAD request to that site. If the response headers indicate a supported image, you can show the preview once. **Show automatically** in settings or **Always check links from** in chat authorizes automatic checks of those links as they become visible. A one-time preview or an automatic check uses a GET request, and the extension checks the response headers before reading the body. Link checks can reach ordinary web pages and can use up one-time links. Choose **Don’t check** to turn off both kinds of checks for links without a file extension.

If a direct preview download from the chat is blocked, Boo can offer to request Chrome access to the image host. Chrome's HTTPS permission for that host covers all ports. Boo's background service worker only downloads previews over HTTPS on the default port (443). It checks both the Chrome permission and your saved approval for the exact origin (scheme, host, and port) before downloading. You can revoke this access in the Links tab separately from your automatic preview and link-check choices.

The site receives the full requested path and any query parameters, along with the network information ordinarily needed to serve the response. Preview requests omit cookies and the page referrer and reject redirects. The extension keeps the resulting preview in the open page. When you scroll away, Boo can keep up to 64 recently hidden image files (16 MiB total) in memory to avoid downloading them again. Removing a message from the chat or leaving the channel releases its cached preview.

## Developer access

The extension has no account, developer-operated collection endpoint, or analytics. Chat messages, composer text, filter rules, and recent emote history are processed on the device and are not sent to the developer. The extension uses the described information to provide its Twitch chat features. It does not sell data or use it for advertising or credit decisions. Use of information received from Google APIs follows the Chrome Web Store User Data Policy, including its Limited Use requirements.

## Questions

For support or privacy questions about the extension, contact the project through its GitHub Issues page.
<https://github.com/xleepy/boo-chat-extension/issues>
