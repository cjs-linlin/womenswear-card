import {readFile} from 'node:fs/promises';
import {createRuntimeDatabase,TEMPLATE_VISIBILITY_MIGRATION_FILES} from './cloudbase-pg-runtime-harness.mjs';
export const PUBLIC_READ_MIGRATION_FILES=Object.freeze([...TEMPLATE_VISIBILITY_MIGRATION_FILES,'20261201153000_card_public_read.sql']);
export async function createPublicReadDatabase({includePublicRead=true,...options}={}) {
  if(!includePublicRead)return createRuntimeDatabase(options);
  const db=await createRuntimeDatabase({...options,includeTemplateVisibility:true});
  try {
    await db.exec(await readFile(new URL('../../cloudbase/migrations/20261201153000_card_public_read.sql',import.meta.url),'utf8'));
    return db;
  }catch(error){await db.close();throw error;}
}
