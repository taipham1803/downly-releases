// SoundCloud: takes the public web client id from the page's own API requests (or, failing
// that, from the desktop site's scripts), resolves the track, then picks the progressive MP3
// or the AAC HLS stream.
provider({
  id: "soundcloud",
  version: 2,
  hosts: ["soundcloud.com", "m.soundcloud.com", "on.soundcloud.com"],

  DESKTOP_UA: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.3 Safari/605.1.15",

  // client_id the page already used in its own api-v2 requests.
  pageClientId: function (ctx) {
    var urls = (ctx.hints && ctx.hints.requests) || [];
    for (var i = 0; i < urls.length; i++) {
      var m = String(urls[i]).match(/[?&]client_id=([A-Za-z0-9]{32})/);
      if (m) return m[1];
    }
    return null;
  },

  clientId: function (html) {
    var scripts = html.match(/https:\/\/[a-z0-9-]+\.sndcdn\.com\/assets\/[^"']+\.js/g) || [];
    var chain = Promise.resolve(null);
    scripts.reverse().slice(0, 8).forEach(function (u) {
      chain = chain.then(function (found) {
        if (found) return found;
        return fetch(u).then(function (r) { return r.text(); }).then(function (js) {
          var m = js.match(/client_?[iI]d\s*[:=]\s*["']([A-Za-z0-9]{32})["']/);
          return m ? m[1] : null;
        }).catch(function () { return null; });
      });
    });
    return chain;
  },

  resolve: function (ctx) {
    var pageUrl = String(ctx.page.url).replace("://m.soundcloud.com", "://soundcloud.com").split("?")[0];
    if (pageUrl.split("/").length < 5) return null; // not a track page
    var self = this, cid;
    var known = self.pageClientId(ctx);
    // The mobile site has no client id in its scripts, so ask for the desktop one.
    return (known ? Promise.resolve(known)
      : fetch("https://soundcloud.com/", { headers: { "User-Agent": self.DESKTOP_UA } })
          .then(function (r) { return r.text(); })
          .then(function (html) { return self.clientId(html); }))
      .then(function (id) {
        if (!id) throw new Error("SoundCloud changed; update site support.");
        cid = id;
        return fetch("https://api-v2.soundcloud.com/resolve?url=" + encodeURIComponent(pageUrl) + "&client_id=" + cid)
          .then(function (r) { return r.ok ? r.json() : null; });
      })
      .then(function (track) {
        if (!track || track.kind !== "track" || !track.media) return null;
        if (track.policy === "BLOCK" || track.policy === "SNIP") throw new Error("This track is only available as a preview.");
        var list = track.media.transcodings || [];
        var pick = list.filter(function (t) { return t.format.protocol === "progressive"; })[0]
          || list.filter(function (t) { return t.format.protocol === "hls" && /mp4|aac/.test(t.format.mime_type); })[0]
          || list.filter(function (t) { return t.format.protocol === "hls" && /mpeg/.test(t.format.mime_type); })[0];
        if (!pick) return null;
        return fetch(pick.url + (pick.url.indexOf("?") > 0 ? "&" : "?") + "client_id=" + cid + (track.track_authorization ? "&track_authorization=" + track.track_authorization : ""))
          .then(function (r) { return r.json(); })
          .then(function (s) {
            var progressive = pick.format.protocol === "progressive";
            return {
              title: (track.user ? track.user.username + " – " : "") + track.title,
              thumb: (track.artwork_url || (track.user && track.user.avatar_url) || "").replace("-large", "-t500x500"),
              duration: track.duration / 1000,
              referer: "https://soundcloud.com/",
              formats: [{ kind: "audio", quality: progressive ? "MP3 128 kbps" : "AAC 160 kbps", url: s.url, container: progressive ? "mp3" : "m4a" }]
            };
          });
      });
  }
});
