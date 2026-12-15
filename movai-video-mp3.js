/* MovAi Video to MP3 converter (2026-12-15).
   Fully client-side: the video never leaves the phone. The browser
   decodes the video's audio track (Web Audio decodeAudioData, works
   for MP4/MOV with AAC audio on iPhone Safari) and a small pure-JS
   MP3 encoder (movai-mp3-encoder.js, lazy-loaded only when someone
   converts) encodes a real MP3. If the encoder cannot load, a WAV
   file is produced instead and the caller must label it honestly.
   API: MovAiVideoMp3.convert(file, {maxDurationSec, onProgress})
     -> Promise<{blob, filename, duration, format: "mp3"|"wav"}>
   onProgress(percent 0-100, stageText) */
(function () {
  "use strict";
  var MAX_FILE_BYTES = 200 * 1024 * 1024; // 200 MB hard cap (phone memory)
  var DEFAULT_MAX_DURATION = 600; // 10 minutes of decoded PCM is already heavy
  var encoderPromise = null;

  function loadEncoder() {
    if (window.lamejs && window.lamejs.Mp3Encoder) return Promise.resolve(true);
    if (encoderPromise) return encoderPromise;
    encoderPromise = new Promise(function (resolve) {
      var sc = document.createElement("script");
      sc.src = "/movai-mp3-encoder.js?v=20261215b";
      sc.onload = function () { resolve(!!(window.lamejs && window.lamejs.Mp3Encoder)); };
      sc.onerror = function () { encoderPromise = null; resolve(false); };
      document.head.appendChild(sc);
    });
    return encoderPromise;
  }

  function baseName(name) {
    var n = String(name || "video").replace(/\.[^.]+$/, "");
    n = n.replace(/[\\/:*?"<>|]/g, "").trim().slice(0, 60);
    return n || "converted";
  }

  function probeDuration(file) {
    return new Promise(function (resolve) {
      var url = "";
      try { url = URL.createObjectURL(file); } catch (e) { resolve(0); return; }
      var v = document.createElement("video");
      var done = false;
      function finish(d) {
        if (done) return; done = true;
        try { URL.revokeObjectURL(url); } catch (e) {}
        resolve(isFinite(d) && d > 0 ? d : 0);
      }
      v.preload = "metadata";
      v.onloadedmetadata = function () { finish(v.duration); };
      v.onerror = function () { finish(0); };
      setTimeout(function () { finish(0); }, 15000);
      v.src = url;
    });
  }

  function readFile(file, onProgress) {
    return new Promise(function (resolve, reject) {
      var rd = new FileReader();
      rd.onprogress = function (e) {
        if (e.lengthComputable && e.total > 0) onProgress(Math.round(e.loaded / e.total * 20), "Reading video…");
      };
      rd.onload = function () { resolve(rd.result); };
      rd.onerror = function () { reject(new Error("Could not read this file. Please try again.")); };
      rd.readAsArrayBuffer(file);
    });
  }

  function decodeAudio(arrayBuffer) {
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return Promise.reject(new Error("This browser cannot decode video audio. Please update your browser."));
    var ctx = new AC();
    return new Promise(function (resolve, reject) {
      var settled = false;
      function ok(buf) { if (!settled) { settled = true; try { ctx.close(); } catch (e) {} resolve(buf); } }
      function bad() {
        if (!settled) {
          settled = true; try { ctx.close(); } catch (e) {}
          reject(new Error("Could not extract audio from this video. MP4 or MOV videos from a phone work best."));
        }
      }
      try {
        var p = ctx.decodeAudioData(arrayBuffer, ok, bad);
        if (p && p.then) p.then(ok, bad);
      } catch (e) { bad(); }
    });
  }

  var LAME_RATES = [8000, 11025, 12000, 16000, 22050, 24000, 32000, 44100, 48000];
  function resampleIfNeeded(buffer) {
    if (LAME_RATES.indexOf(buffer.sampleRate) >= 0) return Promise.resolve(buffer);
    var OC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    if (!OC) return Promise.resolve(buffer);
    var ch = Math.min(2, buffer.numberOfChannels);
    var off = new OC(ch, Math.ceil(buffer.duration * 44100), 44100);
    var src = off.createBufferSource();
    src.buffer = buffer;
    src.connect(off.destination);
    src.start(0);
    return off.startRendering();
  }

  function floatTo16(input, start, end) {
    var out = new Int16Array(end - start);
    for (var i = start; i < end; i++) {
      var v = Math.max(-1, Math.min(1, input[i]));
      out[i - start] = v < 0 ? v * 32768 : v * 32767;
    }
    return out;
  }

  function encodeMp3(buffer, onProgress) {
    return loadEncoder().then(function (ready) {
      if (!ready) return null;
      return new Promise(function (resolve) {
        try {
          var channels = Math.min(2, buffer.numberOfChannels);
          var enc = new window.lamejs.Mp3Encoder(channels, buffer.sampleRate, 192);
          var left = buffer.getChannelData(0);
          var right = channels > 1 ? buffer.getChannelData(1) : null;
          var total = left.length;
          var parts = [];
          var pos = 0;
          var CHUNK = 1152 * 40;
          (function step() {
            try {
              var end = Math.min(total, pos + CHUNK);
              for (var i = pos; i < end; i += 1152) {
                var j = Math.min(total, i + 1152);
                var data = channels > 1
                  ? enc.encodeBuffer(floatTo16(left, i, j), floatTo16(right, i, j))
                  : enc.encodeBuffer(floatTo16(left, i, j));
                if (data.length) parts.push(new Uint8Array(data));
              }
              pos = end;
              onProgress(35 + Math.round(pos / total * 63), "Converting to MP3… " + Math.round(pos / total * 100) + "%");
              if (pos < total) { setTimeout(step, 0); return; }
              var tail = enc.flush();
              if (tail.length) parts.push(new Uint8Array(tail));
              resolve(new Blob(parts, { type: "audio/mpeg" }));
            } catch (e) { resolve(null); }
          })();
        } catch (e) { resolve(null); }
      });
    });
  }

  function encodeWav(buffer) {
    var channels = Math.min(2, buffer.numberOfChannels);
    var rate = buffer.sampleRate;
    var frames = buffer.length;
    var bytes = 44 + frames * channels * 2;
    var ab = new ArrayBuffer(bytes);
    var v = new DataView(ab);
    function wstr(off, s) { for (var i = 0; i < s.length; i++) v.setUint8(off + i, s.charCodeAt(i)); }
    wstr(0, "RIFF"); v.setUint32(4, bytes - 8, true); wstr(8, "WAVEfmt ");
    v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, channels, true);
    v.setUint32(24, rate, true); v.setUint32(28, rate * channels * 2, true);
    v.setUint16(32, channels * 2, true); v.setUint16(34, 16, true);
    wstr(36, "data"); v.setUint32(40, frames * channels * 2, true);
    var chans = [];
    for (var c = 0; c < channels; c++) chans.push(buffer.getChannelData(c));
    var off = 44;
    for (var i = 0; i < frames; i++) {
      for (var k = 0; k < channels; k++) {
        var s = Math.max(-1, Math.min(1, chans[k][i]));
        v.setInt16(off, s < 0 ? s * 32768 : s * 32767, true);
        off += 2;
      }
    }
    return new Blob([ab], { type: "audio/wav" });
  }

  function fmtDur(sec) {
    sec = Math.round(sec || 0);
    return Math.floor(sec / 60) + ":" + ("0" + (sec % 60)).slice(-2);
  }

  function convert(file, opts) {
    opts = opts || {};
    var onProgress = typeof opts.onProgress === "function" ? opts.onProgress : function () {};
    var maxDur = opts.maxDurationSec || DEFAULT_MAX_DURATION;
    if (!file) return Promise.reject(new Error("Please choose a video file first."));
    if (file.size > MAX_FILE_BYTES) {
      return Promise.reject(new Error("This video is too large (" + Math.round(file.size / 1048576) + " MB). Maximum is 200 MB — please trim it or choose a shorter video."));
    }
    onProgress(2, "Checking video…");
    return probeDuration(file).then(function (dur) {
      if (dur && dur > maxDur) {
        throw new Error("This video is " + fmtDur(dur) + " long. Maximum is " + fmtDur(maxDur) + " — please trim it first.");
      }
      return readFile(file, onProgress);
    }).then(function (ab) {
      onProgress(24, "Extracting audio…");
      return decodeAudio(ab);
    }).then(function (buffer) {
      if (!buffer || !buffer.length) throw new Error("No audio found in this video.");
      if (buffer.duration > maxDur + 2) {
        throw new Error("This video is " + fmtDur(buffer.duration) + " long. Maximum is " + fmtDur(maxDur) + " — please trim it first.");
      }
      onProgress(32, "Preparing MP3…");
      return resampleIfNeeded(buffer).then(function (buf) {
        return encodeMp3(buf, onProgress).then(function (blob) {
          onProgress(100, "Done");
          if (blob && blob.size) {
            return { blob: blob, filename: baseName(file.name) + ".mp3", duration: buf.duration, format: "mp3" };
          }
          return { blob: encodeWav(buf), filename: baseName(file.name) + ".wav", duration: buf.duration, format: "wav" };
        });
      });
    });
  }

  window.MovAiVideoMp3 = {
    convert: convert,
    maxFileBytes: MAX_FILE_BYTES,
    baseName: baseName,
    _encodeWav: encodeWav
  };
})();
