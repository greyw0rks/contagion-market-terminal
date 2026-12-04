import worker from '../worker.mjs';

export default {
  fetch(request) {
    return worker.fetch(request,{COINGECKO_API_KEY:process.env.COINGECKO_API_KEY});
  }
};
