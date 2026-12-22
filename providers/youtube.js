// YouTube: asks the player API as several of YouTube's own apps, one after the other, and
// keeps the first whose links really download. YouTube refuses the media links of some apps
// (HTTP 403 without a PO token), for some people and networks only, so a link that looks fine
// can still be refused: each client's streams are tested before they're offered.
// The client list is data so it can be changed remotely (see yt-dlp's INNERTUBE_CLIENTS).
provider({
  id: "youtube",
  version: 4,
  hosts: ["youtube.com", "m.youtube.com", "youtu.be", "youtube-nocookie.com"],

  config: {
    clients: [
      // H.264 + AAC only, up to 1080p60; HLS and direct files without a PO token.
      {
        name: "IOS_PRODUCER", version: "0.147.945", id: 92,
        ua: "com.google.ios.youtubeproducer/0.147.945 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)",
        extra: { deviceMake: "Apple", deviceModel: "iPhone16,2", osName: "iPhone", osVersion: "18.3.2.22D82" }
      },
      // No PO token either, but not for "made for kids" videos.
      {
        name: "VISIONOS", version: "1.02", id: 101,
        ua: "Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15",
        extra: { deviceMake: "Apple", deviceModel: "RealityDevice17,1", osName: "visionOS", osVersion: "26.5.23O471" }
      },
      // Refused for part of the users since 2025.
      {
        name: "IOS", version: "21.26.4", id: 5,
        ua: "com.google.ios.youtube/21.26.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)",
        extra: { deviceMake: "Apple", deviceModel: "iPhone16,2", osName: "iPhone", osVersion: "18.3.2.22D82" }
      }
    ]
  },

  videoId: function (url) {
    var m = String(url).match(/(?:v=|\/shorts\/|youtu\.be\/|\/embed\/|\/live\/|\/v\/)([A-Za-z0-9_-]{11})/);
    return m ? m[1] : null;
  },

  callPlayer: function (videoId, c, visitor) {
    var client = { clientName: c.name, clientVersion: c.version, hl: "en", gl: "US" };
    for (var k in c.extra) client[k] = c.extra[k];
    var headers = {
      "Content-Type": "application/json", "User-Agent": c.ua,
      "X-YouTube-Client-Name": String(c.id), "X-YouTube-Client-Version": c.version,
      "Origin": "https://www.youtube.com"
    };
    if (visitor) { client.visitorData = visitor; headers["X-Goog-Visitor-Id"] = visitor; }
    return fetch("https://www.youtube.com/youtubei/v1/player?prettyPrint=false", {
      method: "POST", headers: headers,
      body: JSON.stringify({ videoId: videoId, context: { client: client }, contentCheckOk: true, racyCheckOk: true })
    }).then(function (r) { return r.ok ? r.json() : { httpStatus: r.status }; })
      .catch(function (e) { return { httpStatus: 0, problem: String(e && e.message || e) }; });
  },

  resolve: function (ctx) {
    var self = this, hints = ctx.hints || {};
    var id = self.videoId(ctx.page.url) || self.videoId(hints.canonical || "");
    if (!id) return null;

    var details = null, visitor = null;
    if (hints.playerResponse) {
      try {
        var pr = JSON.parse(hints.playerResponse);
        if (pr.videoDetails && pr.videoDetails.videoId === id) details = pr.videoDetails;
        visitor = pr.responseContext && pr.responseContext.visitorData;
      } catch (e) {}
    }

    // Clients refused earlier for this download go last.
    var refusedBefore = hints.refused || [];
    var clients = self.config.clients.filter(function (c) { return refusedBefore.indexOf(c.name) < 0; })
      .concat(self.config.clients.filter(function (c) { return refusedBefore.indexOf(c.name) >= 0; }));

    var offline = false, status = null, live = false, refused = false, untested = null, found = null;
    var tryStreams = function (options) {
      // options: [formats, …] from one client; keeps the first set that downloads.
      return options.reduce(function (chain, formats) {
        return chain.then(function () {
          if (found || !formats.length) return null;
          return self.test(formats).then(function (verdict) {
            console.log("youtube", formats[0].source, formats[0].hls ? "HLS" : "direct", formats[0].quality, verdict, Date.now() - started, "ms");
            if (verdict === "ok") found = found || formats;
            else if (verdict === "refused") refused = true;
            else if (!untested) untested = formats;
          });
        });
      }, Promise.resolve());
    };
    var again = [];
    var tryClient = function (c) {
      return self.callPlayer(id, c).then(function (r) {
        console.log("youtube", c.name, "player", r.httpStatus === undefined ? r.playabilityStatus && r.playabilityStatus.status : "HTTP " + r.httpStatus + " " + (r.problem || ""), Date.now() - started, "ms");
        // "Confirm you're not a bot": ask again as the visitor the page already is.
        var st = r.playabilityStatus && r.playabilityStatus.status;
        if (visitor && (r.httpStatus > 0 || st === "LOGIN_REQUIRED")) return self.callPlayer(id, c, visitor);
        return r;
      }).then(function (r) {
        if (r.httpStatus === 0) { offline = true; if (again.indexOf(c) < 0) again.push(c); return; }
        if (r.httpStatus) {
          if (r.httpStatus === 403 || r.httpStatus === 429) refused = true;
          if (again.indexOf(c) < 0) again.push(c);
          return;
        }
        if (found) return;
        if (r.videoDetails) {
          if (!details || !details.lengthSeconds) details = r.videoDetails;
          if (r.videoDetails.isLive) live = true;
        }
        var ps = r.playabilityStatus;
        if (ps && ps.status && ps.status !== "OK" && (!status || status.status !== "LOGIN_REQUIRED")) status = ps;
        if (live || !r.streamingData) return;
        var sd = r.streamingData, duration = details ? parseInt(details.lengthSeconds, 10) || 0 : 0;
        var tag = function (list) { list.forEach(function (f) { f.source = c.name; }); return list; };
        var direct = tag(self.fromAdaptive(sd.adaptiveFormats || []));
        if (!sd.hlsManifestUrl) return tryStreams([direct]);
        return fetch(sd.hlsManifestUrl).then(function (h) {
          if (h.status === 403) refused = true;
          return h.ok ? h.text() : "";
        }, function () { return ""; }).then(function (text) {
          return tryStreams([tag(self.fromHLS(text, sd.hlsManifestUrl, duration)), direct]);
        });
      });
    };

    // Two clients at a time, and the first whose links download wins: YouTube's API now and then
    // answers 403 after several seconds, then accepts the same question a moment later. So
    // everyone gets asked again when nobody had an answer. On a slow connection links that
    // couldn't be tested in time are offered anyway; the app changes source if they're refused.
    var started = Date.now();
    var round = function (list) {
      if (found || live || !list.length || (untested && Date.now() - started > 8000)) return null;
      return new Promise(function (done) {
        var left = list.length;
        var next = function () { if (--left === 0 || found || live) done(); };
        list.forEach(function (c) { tryClient(c).then(next, next); });
      });
    };
    return Promise.resolve(round(clients.slice(0, 2)))
      .then(function () { return round(clients.slice(2)); })
      .then(function () { return round(again.slice()); })
      .then(function () {
      if (live) throw new Error("Live streams can't be saved. Try again once the stream has ended.");
      var formats = found || untested;
      if (!formats) {
        if (refused) throw new Error("YouTube is refusing downloads from this network right now. Wait a few minutes, or switch between Wi-Fi and mobile data, then try again.");
        if (status && status.status === "LOGIN_REQUIRED") throw new Error("This video needs you to sign in, so Downly can't save it.");
        if (status) throw new Error(status.reason || "YouTube won't play this video here.");
        if (offline) throw new Error("Couldn't reach YouTube. Check your connection and try again.");
        throw new Error("YouTube doesn't offer a downloadable stream for this video right now.");
      }
      var thumbs = details && details.thumbnail && details.thumbnail.thumbnails;
      return {
        title: details ? details.title : ctx.page.title,
        thumb: thumbs && thumbs.length ? thumbs[thumbs.length - 1].url : "https://i.ytimg.com/vi/" + id + "/hqdefault.jpg",
        duration: (details && parseInt(details.lengthSeconds, 10)) || null,
        referer: "https://www.youtube.com/",
        formats: formats
      };
    });
  },

  // Downloads two bytes from late in the best video and audio streams (links without a PO
  // token often work at the start only): "ok", "refused", or "unknown" when the network failed.
  test: function (formats) {
    var self = this;
    var video = formats.filter(function (f) { return f.kind === "muted"; })[0];
    var audio = formats.filter(function (f) { return f.kind === "audio"; })[0];
    var peek = function (url, range) {
      return fetch(url, { headers: { Range: range } }).then(function (r) {
        return r.ok ? "ok" : r.status === 403 || r.status === 401 || r.status === 410 ? "refused" : "unknown";
      });
    };
    return Promise.all([video, audio].filter(Boolean).map(function (f) {
      if (!f.hls) return peek(f.url, f.size ? "bytes=" + Math.max(0, f.size - 2) + "-" + (f.size - 1) : "bytes=0-1").catch(function () { return "unknown"; });
      return fetch(f.url).then(function (r) {
        if (!r.ok) return r.status === 403 ? "refused" : "unknown";
        return r.text().then(function (text) {
          var segments = text.split(/\r?\n/).filter(function (l) { return l && l.charAt(0) !== "#"; });
          if (!segments.length) return "unknown";
          return peek(util.absolute(segments[Math.floor(segments.length * 0.7)].trim(), f.url), "bytes=0-1");
        });
      }).catch(function () { return "unknown"; });
    })).then(function (all) {
      return all.indexOf("refused") >= 0 ? "refused" : all.indexOf("unknown") >= 0 ? "unknown" : "ok";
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
          // Dubbed videos list one track per language: keep the original (default) one.
          var rank = (/original/i.test(a.NAME || "") ? 2 : 0) + (a.DEFAULT === "YES" ? 1 : 0);
          var prev = audio[a["GROUP-ID"]];
          if (!prev || rank > prev.rank) audio[a["GROUP-ID"]] = { url: util.absolute(a.URI, base), kbps: kbps, rank: rank };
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
                 container: "mp4", size: size, hls: true });
      out.push({ kind: "muted", quality: q, height: v.height, bitrate: v.bandwidth, url: v.url, container: "mp4", size: size, hls: true });
    });
    Object.keys(audio).map(function (g) { return audio[g]; }).sort(function (a, b) { return b.kbps - a.kbps; })
      .forEach(function (a) {
        out.push({ kind: "audio", quality: a.kbps ? "AAC " + a.kbps + " kbps" : "AAC", bitrate: a.kbps * 1000, url: a.url,
                   container: "m4a", size: duration && a.kbps ? Math.round(a.kbps * 125 * duration) : null, hls: true });
      });
    var seen = {};
    return out.filter(function (f) { var k = f.kind + "|" + f.quality; if (seen[k]) return false; seen[k] = 1; return true; });
  },

  // Separate H.264 and AAC files; the app fetches them in pieces and merges them.
  fromAdaptive: function (raw) {
    var usable = raw.filter(function (f) { return f.url && !f.drmFamilies && !f.isDrc; });
    var size = function (f) { return f.contentLength ? parseInt(f.contentLength, 10) : null; };
    var audio = usable.filter(function (f) {
      return /^audio\/mp4.*mp4a/.test(f.mimeType || "") && (!f.audioTrack || f.audioTrack.audioIsDefault);
    }).sort(function (a, b) { return (b.bitrate || 0) - (a.bitrate || 0); });
    if (!audio.length) return [];
    var best = {}, out = [];
    usable.forEach(function (f) {
      if (!/^video\/mp4.*avc1/.test(f.mimeType || "") || !f.height) return;
      var h = Math.min(f.width || f.height, f.height);
      if (!best[h] || (best[h].bitrate || 0) < (f.bitrate || 0)) best[h] = f;
    });
    Object.keys(best).map(Number).sort(function (a, b) { return b - a; }).forEach(function (h) {
      var f = best[h], q = h + "p" + (f.fps > 30 ? Math.round(f.fps) : "");
      var both = size(f) && size(audio[0]) ? size(f) + size(audio[0]) : null;
      out.push({ kind: "video", quality: q, height: h, bitrate: f.bitrate, url: f.url, audioUrl: audio[0].url, container: "mp4", size: both });
      out.push({ kind: "muted", quality: q, height: h, bitrate: f.bitrate, url: f.url, container: "mp4", size: size(f) });
    });
    var seen = {};
    audio.forEach(function (f) {
      // Same names as the HLS tracks, so a refreshed download finds its format again.
      var q = "AAC " + ({ "139": 48, "140": 128, "141": 256 }[f.itag] || Math.round((f.averageBitrate || f.bitrate || 0) / 1000)) + " kbps";
      if (seen[q]) return;
      seen[q] = 1;
      out.push({ kind: "audio", quality: q, bitrate: f.bitrate, url: f.url, container: "m4a", size: size(f) });
    });
    return out;
  }
});
