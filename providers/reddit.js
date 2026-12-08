// Reddit: the post's .json lists the HLS playlist (video + audio together).
provider({
  id: "reddit",
  version: 1,
  hosts: ["reddit.com", "old.reddit.com", "new.reddit.com"],

  resolve: function (ctx) {
    var url = String(ctx.page.url).split("?")[0].replace(/\/$/, "");
    if (!/\/comments\//.test(url)) return null;
    return fetch(url + ".json").then(function (r) { return r.ok ? r.json() : null; }).then(function (data) {
      var post = data && data[0] && data[0].data.children[0] && data[0].data.children[0].data;
      if (!post) return null;
      var rv = (post.secure_media && post.secure_media.reddit_video) || (post.media && post.media.reddit_video)
        || (post.crosspost_parent_list && post.crosspost_parent_list[0] && post.crosspost_parent_list[0].secure_media && post.crosspost_parent_list[0].secure_media.reddit_video);
      if (!rv || !rv.hls_url) return null;
      var hls = rv.hls_url.replace(/&amp;/g, "&");
      return util.hls(hls).then(function (variants) {
        var formats = [];
        variants.forEach(function (v) {
          formats.push({ kind: "video", quality: v.height + "p", height: v.height, bitrate: v.bandwidth, url: hls, container: "mp4" });
        });
        if (!formats.length) formats.push({ kind: "video", quality: (rv.height || "") + "p", height: rv.height, url: hls, container: "mp4" });
        formats.push({ kind: "muted", quality: rv.height + "p", height: rv.height, url: rv.fallback_url.replace(/&amp;/g, "&"), container: "mp4" });
        formats.push({ kind: "audio", quality: "AAC", url: hls, container: "m4a", transform: "audio" });
        return {
          title: post.title, thumb: (post.thumbnail || "").indexOf("http") === 0 ? post.thumbnail : null,
          duration: rv.duration, referer: "https://www.reddit.com/", formats: formats
        };
      });
    });
  }
});
