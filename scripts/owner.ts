import {mkdirSync,writeFileSync} from 'node:fs'
import {profile,hash} from '../server/auth.js'
process.umask(0o077)
let line=''
for await(const v of process.stdin){line+=v;if(line.includes('\n'))break}
const result=profile.safeParse(JSON.parse(line))
if(!result.success)throw Error('Check administrator fields, phone number and password length.')
const {password,...fields}=result.data
mkdirSync('.private',{recursive:true,mode:0o700})
writeFileSync('.private/owner',JSON.stringify({...fields,hash:await hash(password)}),{flag:'wx',mode:0o600})
console.log('Local administrator provisioned.')
