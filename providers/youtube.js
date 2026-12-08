// YouTube: asks the player API as the iOS app and uses its HLS streams (H.264 up to 1080p,
// AAC audio). Direct googlevideo MP4 links now stop with HTTP 403 after ~5 MB without a
// PO token, and the page's own (web) links need one too, so they're used only as a last
// resort for short files. The client list is data so it can be changed remotely.
provider({
  id: "youtube",
  version: 3,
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

    var details = null;
    if (ctx.hints.playerResponse) {
      try {
        var pr = JSON.parse(ctx.hints.playerResponse);
        if (pr.videoDetails && pr.videoDetails.videoId === id) details = pr.videoDetails;
      } catch (e) {}
    }

    var responses = [];
    var chain = Promise.resolve();
    self.config.clients.forEach(function (c) {
      chain = chain.then(function () {
        if (responses.some(function (r) { return r.streamingData && r.streamingData.hlsManifestUrl; })) return;
        return self.callPlayer(id, c).then(function (r) { if (r) responses.push(r); });
      });
    });

    return chain.then(function () {
      var hls = null, progressive = [], status = null;
      responses.forEach(function (r) {
        if (!details && r.videoDetails) details = r.videoDetails;
        if (!status && r.playabilityStatus) status = r.playabilityStatus;
        var sd = r.streamingData || {};
        if (!hls && sd.hlsManifestUrl) hls = sd.hlsManifestUrl;
        (sd.formats || []).concat(sd.adaptiveFormats || []).forEach(function (f) {
          if (f.url && !f.drmFamilies) progressive.push(f);
        });
      });
      if (!hls && !progressive.length) {
        if (status && status.status === "LOGIN_REQUIRED") throw new Error("This video needs you to sign in, so Downly can't save it.");
        if (status && status.status && status.status !== "OK") throw new Error(status.reason || "YouTube won't play this video here.");
        return null;
      }
      var duration = details ? parseInt(details.lengthSeconds, 10) : 0;
      var finish = function (formats) {
        // Without an HLS stream YouTube only hands out direct links that stop after ~5 MB.
        if (!formats.length) throw new Error("YouTube doesn't offer a downloadable stream for this video right now. Short clips and most newer videos still work.");
        var thumbs = details && details.thumbnail && details.thumbnail.thumbnails;
        return {
          title: details ? details.title : ctx.page.title,
          thumb: thumbs && thumbs.length ? thumbs[thumbs.length - 1].url : "https://i.ytimg.com/vi/" + id + "/hqdefault.jpg",
          duration: duration || null,
          referer: "https://www.youtube.com/",
          formats: formats
        };
      };
      if (hls) {
        return fetch(hls).then(function (r) { return r.text(); }).then(function (text) {
          var formats = self.fromHLS(text, hls, duration);
          return formats.length ? formats : self.fromProgressive(progressive);
        }, function () { return self.fromProgressive(progressive); }).then(finish);
      }
      return finish(self.fromProgressive(progressive));
    });
  },

  // Master playlist → formats. Video variants are H.264 media playlists without sound; their
  // AUDIO group points at an AAC rendition, which the app downloads alongside and merges.
  fromHLS: function (text, base, duration) {
    var lines = text.split(/\r?\n/), audio = {}, variants = [];
    function attrs(line) {
      var out = {}, re = /([A-Z0-9-]+)=("[^"]*"|[^,]*)/g, m;
      while ((m = re.exec(line))) out[m[1]] = m[2].replace(/^"|"$/g, "");
      return out;
    }
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      if (line.indexOf("#EXT-X-MEDIA:") === 0) {
        var a = attrs(line);
        if (a.TYPE === "AUDIO" && a.URI) {
          var itag = (a.URI.match(/\/itag\/(\d+)\//) || [])[1];
          var kbps = { "139": 48, "233": 48, "140": 128, "234": 128 }[itag] || 0;
          var prev = audio[a["GROUP-ID"]];
          if (!prev || kbps > prev.kbps) audio[a["GROUP-ID"]] = { url: util.absolute(a.URI, base), kbps: kbps };
        }
      } else if (line.indexOf("#EXT-X-STREAM-INF:") === 0) {
        var v = attrs(line), next = (lines[i + 1] || "").trim();
        if (!next || next.charAt(0) === "#") continue;
        if (!/avc1/i.test(v.CODECS || "")) continue; // VP9/AV1 can't go into an MP4 on device
        var res = (v.RESOLUTION || "").split("x");
        variants.push({ url: util.absolute(next, base), bandwidth: parseInt(v.BANDWIDTH || "0", 10),
                        height: res.length === 2 ? Math.min(parseInt(res[0], 10), parseInt(res[1], 10)) : null,
                        fps: parseFloat(v["FRAME-RATE"] || "0"), group: v.AUDIO });
      }
    }
    // Best variant per height.
    var best = {};
    variants.forEach(function (v) {
      if (!v.height) return;
      if (!best[v.height] || best[v.height].bandwidth < v.bandwidth) best[v.height] = v;
    });
    var list = Object.keys(best).map(function (k) { return best[k]; }).sort(function (a, b) { return b.height - a.height; });
    var bestAudio = null;
    Object.keys(audio).forEach(function (g) { if (!bestAudio || audio[g].kbps > bestAudio.kbps) bestAudio = audio[g]; });
    var out = [];
    list.forEach(function (v) {
      var q = v.height + "p" + (v.fps > 30 ? Math.round(v.fps) : "");
      var a = (v.group && audio[v.group]) || bestAudio;
      var size = duration ? Math.round(v.bandwidth * duration / 8) : null;
      // Prefer the 128 kbps track for full videos.
      var aUrl = bestAudio ? bestAudio.url : (a && a.url);
      out.push({ kind: "video", quality: q, height: v.height, bitrate: v.bandwidth, url: v.url, audioUrl: aUrl || undefined,
                 container: "mp4", size: size });
      out.push({ kind: "muted", quality: q, height: v.height, bitrate: v.bandwidth, url: v.url, container: "mp4", size: size });
    });
    Object.keys(audio).map(function (g) { return audio[g]; }).sort(function (a, b) { return b.kbps - a.kbps; })
      .forEach(function (a) {
        out.push({ kind: "audio", quality: a.kbps ? "AAC " + a.kbps + " kbps" : "AAC", bitrate: a.kbps * 1000, url: a.url,
                   container: "m4a", size: duration && a.kbps ? Math.round(a.kbps * 125 * duration) : null });
      });
    var seen = {};
    return out.filter(function (f) { var k = f.kind + "|" + f.quality; if (seen[k]) return false; seen[k] = 1; return true; });
  },

  // Direct MP4/M4A links only work for small files now (~5 MB), so only offer those.
  fromProgressive: function (raw) {
    var LIMIT = 4500000, out = [], seen = {};
    raw.forEach(function (f) {
      var size = f.contentLength ? parseInt(f.contentLength, 10) : 0;
      if (!size || size > LIMIT) return;
      var isAudio = /^audio\/mp4/.test(f.mimeType || ""), muxed = /^video\/mp4/.test(f.mimeType || "") && f.audioQuality;
      if (!isAudio && !muxed) return;
      var kind = isAudio ? "audio" : "video";
      var q = isAudio ? Math.round((f.averageBitrate || f.bitrate) / 1000) + " kbps" : (f.qualityLabel || f.height + "p");
      if (seen[kind + q]) return;
      seen[kind + q] = 1;
      out.push({ kind: kind, quality: q, height: f.height || undefined, bitrate: f.bitrate, url: f.url,
                 container: isAudio ? "m4a" : "mp4", size: size });
    });
    return out;
  }
});
