// Facebook: the signed-in page embeds video URLs in its JSON scripts
// (browser_native_hd_url / sd_url). Reels and watch pages use the same fields.
provider({
  id: "facebook",
  version: 1,
  hosts: ["facebook.com", "m.facebook.com", "web.facebook.com", "fb.watch"],

  unescape: function (s) {
    try { return JSON.parse('"' + s + '"'); } catch (e) { return s.replace(/\\\//g, "/"); }
  },

  find: function (text, key) {
    var re = new RegExp('"' + key + '"\\s*:\\s*"((?:[^"\\\\]|\\\\.)+)"', "g"), m, out = [];
    while ((m = re.exec(text))) out.push(this.unescape(m[1]));
    return out;
  },

  resolve: function (ctx) {
    var self = this;
    var vid = (String(ctx.page.url).match(/(?:videos\/|v=|reel\/|watch\/\?v=)(\d{6,})/) || [])[1];
    var blobs = (ctx.hints.jsonScripts || []).map(function (s) { return s.text; });
    if (ctx.hints.playerResponse) blobs.push(ctx.hints.playerResponse);
    var text = blobs.join("\n");

    var build = function (text) {
      // Prefer the block that belongs to the current video id.
      if (vid) {
        var i = text.indexOf('"' + vid + '"');
        if (i > 0) text = text.slice(Math.max(0, i - 20000), i + 20000);
      }
      var hd = self.find(text, "browser_native_hd_url")[0] || self.find(text, "playable_url_quality_hd")[0];
      var sd = self.find(text, "browser_native_sd_url")[0] || self.find(text, "playable_url")[0];
      if (!hd && !sd) return null;
      var img = (text.match(/"preferred_thumbnail":\{"image":\{"uri":"((?:[^"\\]|\\.)+)"/) || [])[1];
      var formats = [];
      if (hd) formats.push({ kind: "video", quality: "HD", height: 720, url: hd, container: "mp4" });
      if (sd) formats.push({ kind: "video", quality: "SD", height: 360, url: sd, container: "mp4" });
      var best = hd || sd;
      formats.push({ kind: "muted", quality: hd ? "HD" : "SD", url: best, container: "mp4", transform: "muted" });
      formats.push({ kind: "audio", quality: "AAC", url: best, container: "m4a", transform: "audio" });
      return { title: ctx.page.title, thumb: img ? self.unescape(img) : ctx.page.thumb, referer: "https://www.facebook.com/", formats: formats };
    };

    var found = build(text);
    if (found) return found;
    // Public videos: try the page without cookies.
    return fetch(ctx.page.url.replace("://m.", "://www."), { headers: { "Accept-Language": "en-US" } })
      .then(function (r) { return r.text(); }).then(build).catch(function () { return null; });
  }
});
