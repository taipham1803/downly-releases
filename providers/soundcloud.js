// SoundCloud: finds the public web client id in the site's scripts, resolves the track,
// then picks the progressive MP3 or the AAC HLS stream.
provider({
  id: "soundcloud",
  version: 1,
  hosts: ["soundcloud.com", "m.soundcloud.com", "on.soundcloud.com"],

  clientId: function (html) {
    var scripts = html.match(/https:\/\/a-v2\.sndcdn\.com\/assets\/[^"']+\.js/g) || [];
    var chain = Promise.resolve(null);
    scripts.reverse().slice(0, 8).forEach(function (u) {
      chain = chain.then(function (found) {
        if (found) return found;
        return fetch(u).then(function (r) { return r.text(); }).then(function (js) {
          var m = js.match(/client_id\s*[:=]\s*"([A-Za-z0-9]{32})"/);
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
    return fetch("https://soundcloud.com/").then(function (r) { return r.text(); })
      .then(function (html) { return self.clientId(html); })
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
