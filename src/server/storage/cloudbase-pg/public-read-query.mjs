import {StorageConfigurationError} from '../errors.mjs';
import {createBackendUnavailableError} from './error-protocol.mjs';
import {isPublicReadResult} from './public-read-registry.mjs';

// Whole-card reads share the linear scheduler, deadline and cancellation scope.
export function createPublicReadQuery({bus,linearQuery}={}) {
  if(!bus||typeof bus.callRuntime!=='function'||!linearQuery||typeof linearQuery.publicView!=='function'
    ||typeof linearQuery.withReadScope!=='function')throw new StorageConfigurationError();
  async function publicView(kind,card,revision,id=null,section=null) {
    if(kind!=='card')return linearQuery.publicView(kind,card,revision,id,section);
    return linearQuery.withReadScope(async scope=>{
      scope.check();
      const result=await scope.schedule(()=>bus.callRuntime('card_cards_v4_public_read',{card,version:revision??null},{signal:scope.signal}));
      scope.check();
      if(!isPublicReadResult(result)||result.value.card!==card||revision!=null&&result.value.revision!==revision)throw createBackendUnavailableError('protocol');
      scope.check();
      return result.value;
    });
  }
  return Object.freeze({publicView});
}
