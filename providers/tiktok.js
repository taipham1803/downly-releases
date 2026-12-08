// TikTok: the rehydration JSON on the video page lists the play addresses per bitrate.
provider({
  id: "tiktok",
  version: 1,
  hosts: ["tiktok.com", "m.tiktok.com"],

  resolve: function (ctx) {
    var id = (String(ctx.page.url).match(/\/video\/(\d+)/) || [])[1];
    var scripts = ctx.hints.jsonScripts || [];
    var data = null;
    scripts.forEach(function (s) {
      if (data || (s.id !== "__UNIVERSAL_DATA_FOR_REHYDRATION__" && s.id !== "SIGI_STATE")) return;
      try { data = JSON.parse(s.text); } catch (e) {}
    });
    var item = null;
    if (data && data.__DEFAULT_SCOPE__) {
      var d = data.__DEFAULT_SCOPE__["webapp.video-detail"];
      item = d && d.itemInfo && d.itemInfo.itemStruct;
    } else if (data && data.ItemModule) {
      item = id ? data.ItemModule[id] : data.ItemModule[Object.keys(data.ItemModule)[0]];
    }
    if (!item || !item.video) return null;
    var v = item.video, formats = [], seen = {};
    (v.bitrateInfo || []).forEach(function (b) {
      var url = b.PlayAddr && b.PlayAddr.UrlList && b.PlayAddr.UrlList[b.PlayAddr.UrlList.length - 1];
      var h = b.PlayAddr && Math.min(b.PlayAddr.Width || 0, b.PlayAddr.Height || 0);
      var q = (h || "") + "p";
      if (!url || seen[q] || /bytevc1|h265/i.test(b.CodecType || "")) return;
      seen[q] = 1;
      formats.push({ kind: "video", quality: q, height: h, bitrate: b.Bitrate, url: url, container: "mp4" });
    });
    if (!formats.length && (v.playAddr || v.downloadAddr)) {
      formats.push({ kind: "video", quality: (v.height ? Math.min(v.width, v.height) + "p" : "Original"), height: v.height, url: v.playAddr || v.downloadAddr, container: "mp4" });
    }
    if (!formats.length) return null;
    formats.sort(function (a, b) { return (b.height || 0) - (a.height || 0); });
    var best = formats[0];
    formats.push({ kind: "muted", quality: best.quality, height: best.height, url: best.url, container: "mp4", transform: "muted" });
    if (item.music && item.music.playUrl) formats.push({ kind: "audio", quality: "Sound", url: item.music.playUrl, container: "mp3" });
    else formats.push({ kind: "audio", quality: "AAC", url: best.url, container: "m4a", transform: "audio" });
    return {
      title: (item.author && item.author.uniqueId ? "@" + item.author.uniqueId + " – " : "") + String(item.desc || "").slice(0, 70),
      thumb: v.cover || v.originCover,
      duration: v.duration,
      referer: "https://www.tiktok.com/",
      formats: formats
    };
  }
});
