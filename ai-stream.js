(function () {
  "use strict";

  const MAX_RECORD_CHARS = 256 * 1024;

  async function* events(body, contentType) {
    if (!body) throw new Error("AI-antwoord bevat geen stream");

    const isNdjson = contentType.includes("application/x-ndjson");
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let data = "";

    function parse(line) {
      if (line === "[DONE]") return { done: true };
      if (!line) return {};
      try {
        return { value: JSON.parse(line) };
      } catch {
        throw new Error("Ongeldig AI-streambericht");
      }
    }

    function readLine(line) {
      if (isNdjson) return parse(line.trim());
      if (!line) {
        const record = data;
        data = "";
        return parse(record);
      }
      if (line !== "data" && !line.startsWith("data:")) return {};

      const value = line.slice(5).replace(/^ /, "");
      // Some providers emit consecutive complete data lines without blank separators.
      if (data) {
        let previous;
        try { previous = parse(data); } catch {}
        if (previous) {
          data = value;
          return previous;
        }
      }
      data += (data ? "\n" : "") + value;
      if (data.length > MAX_RECORD_CHARS) throw new Error("AI-streambericht is te groot");
      return {};
    }

    try {
      while (true) {
        const chunk = await reader.read();
        buffer += chunk.done ? decoder.decode() : decoder.decode(chunk.value, { stream: true });
        // Normalize CRLF and bare CR only after the next byte is known.
        const tail = !chunk.done && buffer.endsWith("\r") ? "\r" : "";
        const lines = (tail ? buffer.slice(0, -1) : buffer).split(/\r\n|\r|\n/);
        buffer = lines.pop() + tail;
        if (chunk.done) lines.push(buffer, "");

        for (const line of lines) {
          if (line.length > MAX_RECORD_CHARS) throw new Error("AI-streambericht is te groot");
          const record = readLine(line);
          if (record.done) return;
          if (record.value != null) yield record.value;
        }

        if (buffer.length > MAX_RECORD_CHARS) throw new Error("AI-streambericht is te groot");
        if (chunk.done) return;
      }
    } finally {
      try { await reader.cancel(); } catch {}
      reader.releaseLock();
    }
  }

  function isStreaming(contentType) {
    return contentType.includes("text/event-stream") || contentType.includes("application/x-ndjson");
  }

  window.WDAIStream = { events, isStreaming };
})();
