export class Session {
  generation = 0;
  worker = null;

  start(worker, receive, fail) {
    this.clear();
    const generation = this.generation;
    this.worker = worker;
    this.controller = new AbortController();
    worker.onmessage = ({ data }) => {
      if (this.generation === generation && data.generation === generation) receive(data);
    };
    worker.onerror = worker.onmessageerror = () => {
      if (this.generation === generation) fail();
    };
    return this.controller.signal;
  }

  send(type, fields = {}) {
    this.worker?.postMessage({ type, ...fields, generation: this.generation });
  }

  clear() {
    this.generation++;
    this.controller?.abort();
    this.controller = null;
    if (this.worker) {
      this.worker.onmessage = this.worker.onerror = this.worker.onmessageerror = null;
      this.worker.terminate();
      this.worker = null;
    }
  }
}
