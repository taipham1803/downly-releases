// Any other site: when the page has a main video or audio file, offer
// video / audio-only / muted and the HLS qualities. Otherwise show page media.
provider({
  id: "generic",
  version: 1,
  hosts: ["*"],

  resolve: function (ctx) {
    var media = ctx.media || [];
    var videos = media.filter(function (m) { return m.kind === "video"; })
      .sort(function (a, b) { return (b.width * b.height || 0) - (a.width * a.height || 0) || (b.stream ? 1 : 0) - (a.stream ? 1 : 0); });
    var audios = media.filter(function (m) { return m.kind === "audio"; });
    // Several unrelated videos (a gallery) read better as a list.
    if (videos.length > 3 || (!videos.length && audios.length !== 1)) return null;
    var main = videos[0];

    if (!main) {
      var a = audios[0];
      return { title: a.title, thumb: ctx.page.thumb, duration: a.duration,
               formats: [{ kind: "audio", quality: a.ext.toUpperCase(), url: a.url, container: a.ext }] };
    }

    var base = { title: main.title && main.title !== ctx.page.host ? main.title : ctx.page.title, thumb: main.thumb || ctx.page.thumb,
                 duration: main.duration, referer: ctx.page.url, formats: [] };
    if (main.stream) {
      return util.hls(main.url).then(function (variants) {
        variants.forEach(function (v) {
          base.formats.push({ kind: "video", quality: v.height ? v.height + "p" : Math.round(v.bandwidth / 1000) + " kbps", height: v.height, bitrate: v.bandwidth, url: main.url, container: "mp4" });
        });
        if (!base.formats.length) base.formats.push({ kind: "video", quality: "Original", url: main.url, container: "mp4" });
        base.formats.push({ kind: "audio", quality: "AAC", url: main.url, container: "m4a", transform: "audio" });
        base.formats.push({ kind: "muted", quality: "Original", url: main.url, container: "mp4", transform: "muted" });
        return base;
      }).catch(function () { return null; });
    }
    var q = main.height ? Math.min(main.width, main.height) + "p" : "Original";
    base.formats.push({ kind: "video", quality: q, height: main.height, url: main.url, container: main.ext === "webm" ? "webm" : "mp4" });
    if (main.ext !== "webm") {
      base.formats.push({ kind: "audio", quality: "AAC", url: main.url, container: "m4a", transform: "audio" });
      base.formats.push({ kind: "muted", quality: q, height: main.height, url: main.url, container: "mp4", transform: "muted" });
    }
    return base;
  }
});
