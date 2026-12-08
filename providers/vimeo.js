// Vimeo: the player config lists progressive files and an HLS playlist.
provider({
  id: "vimeo",
  version: 1,
  hosts: ["vimeo.com", "player.vimeo.com"],

  resolve: function (ctx) {
    var src = [ctx.page.url].concat(ctx.hints.frames || []).join(" ");
    var m = src.match(/vimeo\.com\/(?:video\/|channels\/[^\/]+\/|groups\/[^\/]+\/videos\/)?(\d{6,})/);
    if (!m) return null;
    var id = m[1];
    return fetch("https://player.vimeo.com/video/" + id + "/config", { headers: { Referer: ctx.page.url } })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (cfg) {
        if (!cfg || !cfg.request) return null;
        var files = cfg.request.files || {};
        var formats = [];
        (files.progressive || []).forEach(function (p) {
          formats.push({ kind: "video", quality: p.quality, height: p.height, url: p.url, container: "mp4" });
          formats.push({ kind: "muted", quality: p.quality, height: p.height, url: p.url, container: "mp4", transform: "muted" });
        });
        var hlsCdn = files.hls && files.hls.cdns && (files.hls.cdns[files.hls.default_cdn] || Object.values(files.hls.cdns)[0]);
        var done = function () {
          var best = formats.filter(function (f) { return f.kind === "video"; })[0];
          if (best) formats.push({ kind: "audio", quality: "AAC", url: best.url, container: "m4a", transform: "audio" });
          var video = cfg.video || {};
          return { title: video.title, thumb: video.thumbs && (video.thumbs["1280"] || video.thumbs.base), duration: video.duration,
                   referer: "https://player.vimeo.com/", formats: formats };
        };
        if (!hlsCdn) return done();
        return util.hls(hlsCdn.url).then(function (variants) {
          variants.forEach(function (v) {
            if (formats.some(function (f) { return f.height === v.height; })) return;
            formats.push({ kind: "video", quality: v.height + "p", height: v.height, bitrate: v.bandwidth, url: hlsCdn.url, container: "mp4" });
          });
          return done();
        }).catch(done);
      });
  }
});
