// YouTube: reads the page's player response, then asks the player API with clients that
// return plain stream URLs. The client list is data so it can be changed remotely when
// YouTube changes what each client returns.
provider({
  id: "youtube",
  version: 1,
  hosts: ["youtube.com", "m.youtube.com", "youtu.be", "youtube-nocookie.com"],

  config: {
    clients: [
      {
        name: "IOS", version: "20.10.4", id: 5,
        ua: "com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)",
        extra: { deviceMake: "Apple", deviceModel: "iPhone16,2", osName: "iPhone", osVersion: "18.3.2.22D82" }
      },
      {
        name: "ANDROID_VR", version: "1.62.27", id: 28,
        ua: "com.google.android.apps.youtube.vr.oculus/1.62.27 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip",
        extra: { deviceMake: "Oculus", deviceModel: "Quest 3", androidSdkVersion: 32, osName: "Android", osVersion: "12L" }
      }
    ]
  },

  videoId: function (url) {
    var m = String(url).match(/(?:v=|\/shorts\/|youtu\.be\/|\/embed\/|\/live\/|\/v\/)([A-Za-z0-9_-]{11})/);
    return m ? m[1] : null;
  },

  callPlayer: function (videoId, c) {
    var client = { clientName: c.name, clientVersion: c.version, hl: "en", gl: "US" };
    for (var k in c.extra) client[k] = c.extra[k];
    return fetch("https://www.youtube.com/youtubei/v1/player?prettyPrint=false", {
      method: "POST",
      headers: {
        "Content-Type": "application/json", "User-Agent": c.ua,
        "X-YouTube-Client-Name": String(c.id), "X-YouTube-Client-Version": c.version,
        "Origin": "https://www.youtube.com"
      },
      body: JSON.stringify({ videoId: videoId, context: { client: client }, contentCheckOk: true, racyCheckOk: true })
    }).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; });
  },

  resolve: function (ctx) {
    var self = this;
    var id = self.videoId(ctx.page.url) || self.videoId(ctx.hints.canonical || "");
    if (!id) return null;

    var responses = [];
    if (ctx.hints.playerResponse) {
      try {
        var pr = JSON.parse(ctx.hints.playerResponse);
        if (pr.videoDetails && pr.videoDetails.videoId === id) responses.push(pr);
      } catch (e) {}
    }

    var chain = Promise.resolve();
    self.config.clients.forEach(function (c) {
      chain = chain.then(function () {
        if (self.hasDirect(responses)) return;
        return self.callPlayer(id, c).then(function (r) { if (r) responses.push(r); });
      });
    });

    return chain.then(function () {
      var details = null, formats = [], hls = null;
      responses.forEach(function (r) {
        if (!details && r.videoDetails) details = r.videoDetails;
        var sd = r.streamingData || {};
        if (!hls && sd.hlsManifestUrl) hls = sd.hlsManifestUrl;
        (sd.formats || []).concat(sd.adaptiveFormats || []).forEach(function (f) {
          if (f.url && !f.drmFamilies) formats.push(f);
        });
      });
      var status = responses.length && responses[0].playabilityStatus;
      if (status && status.status === "LOGIN_REQUIRED") throw new Error("This video needs you to sign in, so Downly can't save it.");
      if (!formats.length && !hls) return null;
      return self.build(ctx, id, details, formats, hls);
    });
  },

  hasDirect: function (responses) {
    return responses.some(function (r) {
      var sd = r.streamingData || {};
      return (sd.adaptiveFormats || []).some(function (f) { return f.url && /avc1/.test(f.mimeType || ""); });
    });
  },

  build: function (ctx, id, details, raw, hls) {
    var out = [], seen = {};
    function push(f) {
      var key = f.kind + "|" + f.quality;
      if (seen[key]) return;
      seen[key] = 1;
      out.push(f);
    }
    var mp4Video = raw.filter(function (f) { return /^video\/mp4/.test(f.mimeType) && /avc1/.test(f.mimeType) && !f.audioQuality; })
      .sort(function (a, b) { return (b.height || 0) - (a.height || 0) || (b.bitrate || 0) - (a.bitrate || 0); });
    var m4aAudio = raw.filter(function (f) { return /^audio\/mp4/.test(f.mimeType); })
      .sort(function (a, b) { return (b.bitrate || 0) - (a.bitrate || 0); });
    var muxed = raw.filter(function (f) { return /^video\/mp4/.test(f.mimeType) && f.audioQuality; });
    var bestAudio = m4aAudio[0];

    mp4Video.forEach(function (v) {
      var q = (v.qualityLabel || (v.height + "p")).replace(/p\d+$/, "p") + (v.fps > 30 ? v.fps : "");
      var size = v.contentLength ? parseInt(v.contentLength, 10) : null;
      if (bestAudio) push({ kind: "video", quality: q, height: v.height, bitrate: v.bitrate, url: v.url, audioUrl: bestAudio.url, container: "mp4",
                            size: size && bestAudio.contentLength ? size + parseInt(bestAudio.contentLength, 10) : size });
      push({ kind: "muted", quality: q, height: v.height, bitrate: v.bitrate, url: v.url, container: "mp4", size: size });
    });
    muxed.forEach(function (v) {
      push({ kind: "video", quality: v.qualityLabel || (v.height + "p"), height: v.height, bitrate: v.bitrate, url: v.url, container: "mp4",
             size: v.contentLength ? parseInt(v.contentLength, 10) : null });
    });
    m4aAudio.forEach(function (a) {
      push({ kind: "audio", quality: Math.round((a.averageBitrate || a.bitrate) / 1000) + " kbps", bitrate: a.bitrate, url: a.url, container: "m4a",
             size: a.contentLength ? parseInt(a.contentLength, 10) : null });
    });

    var finish = function () {
      var thumbs = details && details.thumbnail && details.thumbnail.thumbnails;
      return {
        title: details ? details.title : ctx.page.title,
        thumb: thumbs && thumbs.length ? thumbs[thumbs.length - 1].url : "https://i.ytimg.com/vi/" + id + "/hqdefault.jpg",
        duration: details ? parseInt(details.lengthSeconds, 10) : null,
        referer: "https://www.youtube.com/",
        formats: out
      };
    };

    // HLS covers higher resolutions when progressive MP4 isn't offered.
    if (hls) {
      return util.hls(hls).then(function (variants) {
        variants.forEach(function (v) {
          if (!v.height) return;
          push({ kind: "video", quality: v.height + "p", height: v.height, bitrate: v.bandwidth, url: hls, container: "mp4" });
        });
        return finish();
      }).catch(finish);
    }
    return finish();
  }
});
