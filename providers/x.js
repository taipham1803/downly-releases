// X / Twitter: the public embed (syndication) endpoint lists every video variant.
provider({
  id: "x",
  version: 1,
  hosts: ["x.com", "twitter.com", "mobile.twitter.com", "mobile.x.com"],

  token: function (id) {
    return ((Number(id) / 1e15) * Math.PI).toString(36).replace(/(0+|\.)/g, "");
  },

  resolve: function (ctx) {
    var m = String(ctx.page.url).match(/\/status(?:es)?\/(\d+)/);
    if (!m) return null;
    var id = m[1];
    var url = "https://cdn.syndication.twimg.com/tweet-result?id=" + id + "&lang=en&token=" + this.token(id);
    return fetch(url).then(function (r) { return r.ok ? r.json() : null; }).then(function (data) {
      if (!data) return null;
      var tweet = data.quoted_tweet && !(data.mediaDetails || []).length ? data.quoted_tweet : data;
      var media = (tweet.mediaDetails || []).filter(function (d) { return d.video_info; });
      if (!media.length) return null;
      var v = media[0];
      var formats = [];
      (v.video_info.variants || []).forEach(function (x) {
        if (x.content_type !== "video/mp4") return;
        var res = String(x.url).match(/\/(\d+)x(\d+)\//);
        var h = res ? Math.min(parseInt(res[1], 10), parseInt(res[2], 10)) : null;
        var q = h ? h + "p" : Math.round((x.bitrate || 0) / 1000) + " kbps";
        formats.push({ kind: "video", quality: q, height: h, bitrate: x.bitrate, url: x.url, container: "mp4" });
        formats.push({ kind: "muted", quality: q, height: h, bitrate: x.bitrate, url: x.url, container: "mp4", transform: "muted" });
        formats.push({ kind: "audio", quality: q, height: h, bitrate: x.bitrate, url: x.url, container: "m4a", transform: "audio" });
      });
      // Only one audio choice is useful (best source).
      var audio = formats.filter(function (f) { return f.kind === "audio"; }).sort(function (a, b) { return (b.bitrate || 0) - (a.bitrate || 0); })[0];
      formats = formats.filter(function (f) { return f.kind !== "audio"; });
      if (audio) { audio.quality = "AAC"; formats.push(audio); }
      return {
        title: (tweet.user ? "@" + tweet.user.screen_name + " – " : "") + String(tweet.text || "").replace(/https:\/\/t\.co\/\S+/g, "").trim().slice(0, 70),
        thumb: v.media_url_https,
        duration: v.video_info.duration_millis ? v.video_info.duration_millis / 1000 : null,
        referer: "https://x.com/",
        formats: formats
      };
    });
  }
});
