// One of the threads that answer the bots' sight and route questions.
import { serve } from '../sim/serve.js';

const handle = serve((msg, transfer) => self.postMessage(msg, transfer));
self.onmessage = (e) => handle(e.data);
