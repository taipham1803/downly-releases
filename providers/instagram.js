// Instagram: posts and reels carry video_versions / image_versions2 in the page JSON.
provider({
  id: "instagram",
  version: 1,
  hosts: ["instagram.com"],

  resolve: function (ctx) {
    var code = (String(ctx.page.url).match(/\/(?:p|reel|reels|tv)\/([A-Za-z0-9_-]+)/) || [])[1];
    if (!code) return null;
    var text = (ctx.hints.jsonScripts || []).map(function (s) { return s.text; }).join("\n");
    var i = text.indexOf('"code":"' + code + '"');
    if (i > 0) text = text.slice(Math.max(0, i - 60000), i + 60000);

    var versions = [], m, re = /"video_versions":(\[[^\]]*\])/g;
    while ((m = re.exec(text))) {
      try { versions = versions.concat(JSON.parse(m[1])); } catch (e) {}
    }
    if (!versions.length) return null;
    var seen = {}, formats = [];
    versions.sort(function (a, b) { return (b.height || 0) - (a.height || 0); }).forEach(function (v) {
      var q = Math.min(v.width, v.height) + "p";
      if (seen[q]) return;
      seen[q] = 1;
      formats.push({ kind: "video", quality: q, height: v.height, url: v.url, container: "mp4" });
    });
    var best = formats[0];
    formats.push({ kind: "muted", quality: best.quality, height: best.height, url: best.url, container: "mp4", transform: "muted" });
    formats.push({ kind: "audio", quality: "AAC", url: best.url, container: "m4a", transform: "audio" });
    var cap = (text.match(/"caption":\{[^}]*?"text":"((?:[^"\\]|\\.)*)"/) || [])[1];
    var img = (text.match(/"image_versions2":\{"candidates":\[\{[^}]*?"url":"((?:[^"\\]|\\.)+)"/) || [])[1];
    var unesc = function (s) { try { return JSON.parse('"' + s + '"'); } catch (e) { return s; } };
    return {
      title: cap ? unesc(cap).split("\n")[0].slice(0, 80) : ctx.page.title,
      thumb: img ? unesc(img) : ctx.page.thumb,
      referer: "https://www.instagram.com/",
      formats: formats
    };
  }
});
