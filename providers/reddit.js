// Reddit: the post's player lists MP4s with sound in every size; its HLS playlist is public too.
provider({
  id: "reddit",
  version: 2,
  hosts: ["reddit.com", "old.reddit.com", "new.reddit.com"],

  resolve: function (ctx) {
    var url = String(ctx.page.url).split(/[?#]/)[0].replace(/\/$/, "");
    var post = (url.match(/\/comments\/([a-z0-9]+)/i) || [])[1];
    if (!post) return null;
    var hints = ctx.hints || {}, pageTitle = String(ctx.page.title || "").replace(/ : r\/\w+$/, "");

    function media(title, thumb, duration, formats) {
      return { title: title || pageTitle, thumb: /^https?:/.test(thumb || "") ? thumb : null, duration: duration || null,
               referer: "https://www.reddit.com/", formats: formats };
    }

    // MP4s named by the post's own player (Downly 1.2.1 and later pass it on).
    function files(player) {
      var list, best = {};
      try { list = JSON.parse(player.mp4).playbackMp4s; } catch (e) { return null; }
      ((list && list.permutations) || []).forEach(function (p) {
        var s = p.source || {}, d = s.dimensions || {}, h = Math.min(d.width || 0, d.height || 0);
        if (s.url && h && (!best[h] || best[h].bitrate < s.bitrateBps)) best[h] = { url: s.url, height: h, bitrate: s.bitrateBps };
      });
      var sizes = Object.keys(best).map(function (k) { return best[k]; }).sort(function (a, b) { return b.height - a.height; });
      if (!sizes.length) return null;
      var formats = sizes.map(function (v) { return { kind: "video", quality: v.height + "p", height: v.height, bitrate: v.bitrate, url: v.url, container: "mp4" }; });
      formats.push({ kind: "muted", quality: sizes[0].height + "p", height: sizes[0].height, url: sizes[0].url, container: "mp4", transform: "muted" });
      formats.push({ kind: "audio", quality: "AAC", url: sizes[0].url, container: "m4a", transform: "audio" });
      return media(player.title, player.poster, list.duration, formats);
    }

    function playlist(address, title, thumb, duration) {
      return util.hls(address).then(function (variants) {
        if (!variants.length) return null;
        var formats = variants.map(function (v) {
          return { kind: "video", quality: v.height + "p", height: v.height, bitrate: v.bandwidth, url: address, container: "mp4" };
        });
        formats.push({ kind: "muted", quality: variants[0].height + "p", height: variants[0].height, bitrate: variants[0].bandwidth, url: address, container: "mp4", transform: "muted" });
        formats.push({ kind: "audio", quality: "AAC", url: address, container: "m4a", transform: "audio" });
        return media(title, thumb, duration, formats);
      });
    }

    function videoID(address) { return (String(address || "").match(/\/\/(?:v|packaged-media)\.redd\.it\/([a-z0-9]+)/i) || [])[1]; }
    function letters(s) { return String(s).toLowerCase().replace(/[^a-z0-9]/g, ""); }

    // Older versions only pass the videos on the page. A poster is named after its post, which tells
    // the post's own video from an ad's.
    function onPage() {
      var slug = letters((url.match(/\/comments\/[a-z0-9]+\/([^\/]+)/i) || [])[1] || "");
      return (ctx.media || []).filter(function (m) {
        if (m.kind !== "video" || !videoID(m.url)) return false;
        var name = (String(m.thumb || "").match(/redd\.it\/([^\/?]+)-v0-/) || [])[1];
        return !name || !slug || letters(name).indexOf(slug) === 0 || slug.indexOf(letters(name)) === 0;
      })[0];
    }

    function fromJSON() {
      return fetch(url + ".json").then(function (r) { return r.ok ? r.json() : null; }).then(function (data) {
        var p = data && data[0] && data[0].data.children[0] && data[0].data.children[0].data;
        if (!p) return null;
        var parent = p.crosspost_parent_list && p.crosspost_parent_list[0];
        var rv = [p.secure_media, p.media, parent && parent.secure_media].map(function (m) { return m && m.reddit_video; }).filter(Boolean)[0];
        return rv && rv.hls_url ? playlist(rv.hls_url.replace(/&amp;/g, "&"), p.title, p.thumbnail, rv.duration) : null;
      });
    }

    var player = (hints.players || []).filter(function (p) { return (p.posts || []).indexOf("t3_" + post) >= 0; })[0];
    var found = player && files(player);
    if (found) return found;
    var item = player ? null : onPage();
    var id = videoID(player ? player.src : item && item.url);
    var list = id ? playlist("https://v.redd.it/" + id + "/HLSPlaylist.m3u8", player && player.title, player ? player.poster : item.thumb, item && item.duration)
      .catch(function () { return null; }) : Promise.resolve(null);
    return list.then(function (res) { return res || fromJSON(); });
  }
});
