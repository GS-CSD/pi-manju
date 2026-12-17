// Only Studio's declared functions may cross the provider boundary into Codex.
// Rebuild SSE envelopes from validated JSON so an event header cannot override its type.
export function studioResponseStream(res, allowed, report = () => {}) {
  const decoder = new TextDecoder();
  let buffer = '', status = 0, failed = false;
  function checkItem(item) {
    if (!item || !['reasoning','message','function_call','compaction'].includes(item.type)) throw Error();
    if (item.type === 'function_call' && (!allowed.has(item.name) || item.namespace)) throw Error();
  }
  function append(text) {
    buffer += text;
    let delimiter;
    while ((delimiter = /\r?\n\r?\n/.exec(buffer))) {
      const raw = buffer.slice(0,delimiter.index);
      buffer = buffer.slice(delimiter.index + delimiter[0].length);
      const data = raw.split(/\r?\n/).filter(line=>line.startsWith('data:')).map(line=>line.slice(5).trimStart()).join('\n');
      if (!data || data === '[DONE]') continue;
      const event=JSON.parse(data);
      if (!/^(?:response\.[a-z_.]+|error)$/.test(event.type)) throw Error();
      if (event.type === 'response.failed' || event.type === 'error') report('CODEX_STREAM_INTERRUPTED');
      if (event.type === 'response.incomplete') report('CODEX_INCOMPLETE');
      if (event.type.startsWith('response.output_item.')) checkItem(event.item);
      if (event.response?.output) event.response.output.forEach(checkItem);
      res.write('event: '+event.type+'\ndata: '+JSON.stringify(event)+'\n\n');
    }
    if (buffer.length > 4*1024*1024) throw Error();
  }
  return {
    get headersSent(){return res.headersSent;},
    once:res.once.bind(res), off:res.off.bind(res),
    writeHead(code){status=code;res.writeHead(code,{'content-type':code===200?'text/event-stream':'application/json'});},
    write(chunk){
      if(status!==200 || failed)return false;
      try {append(typeof chunk==='string'?chunk:decoder.decode(chunk,{stream:true}));return true;}
      catch {failed=true;report('CODEX_PROTOCOL_ERROR');res.destroy();return false;}
    },
    end(chunk){
      if(chunk)this.write(chunk);
      // Some gateways close immediately after the final JSON line.
      // Still parse and validate the entire event; never invent completion.
      if(!failed && status===200) this.write(decoder.decode()+'\n\n');
      res.end();
    }
  };
}
