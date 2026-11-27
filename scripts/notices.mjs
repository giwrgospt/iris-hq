import {readFile,readdir,stat,writeFile} from 'node:fs/promises'
import {join,dirname} from 'node:path'
import {fileURLToPath} from 'node:url'

const root=dirname(dirname(fileURLToPath(import.meta.url)))

async function walkDependencies(nodeModulesDir,deps){
 const packages=[]
 for(const name of Object.keys(deps)){
  const pkgDir=join(nodeModulesDir,name)
  try{
   const pkgJsonPath=join(pkgDir,'package.json')
   const pkgJson=JSON.parse(await readFile(pkgJsonPath,'utf8'))
   
   // Find LICENSE file (various names)
   let licenseText=''
   const licenseNames=['LICENSE','LICENSE.md','LICENSE.txt','LICENCE','LICENCE.md','LICENCE.txt','license','license.md','license.txt']
   for(const fname of licenseNames){
    try{
     licenseText=await readFile(join(pkgDir,fname),'utf8')
     break
    }catch{/* try next */}
   }
   
   packages.push({
    name:pkgJson.name??name,
    version:pkgJson.version??'unknown',
    license:pkgJson.license??'unknown',
    licenseText
   })
   
   // Recursively walk nested dependencies
   if(pkgJson.dependencies){
    const nested=await walkDependencies(nodeModulesDir,pkgJson.dependencies)
    packages.push(...nested)
   }
  }catch{
   // Skip packages that can't be read
  }
 }
 return packages
}

export async function generateNotices(outputPath){
 const appDir=join(root,'app')
 const appPkgJson=JSON.parse(await readFile(join(appDir,'package.json'),'utf8'))
 const nodeModulesDir=join(appDir,'node_modules')
 
 // Walk only production dependencies
 const deps=appPkgJson.dependencies??{}
 const packages=await walkDependencies(nodeModulesDir,deps)
 
 // Deduplicate by name@version
 const seen=new Set()
 const unique=[]
 for(const pkg of packages){
  const key=`${pkg.name}@${pkg.version}`
  if(!seen.has(key)){
   seen.add(key)
   unique.push(pkg)
  }
 }
 
 // Sort by name
 unique.sort((a,b)=>a.name.localeCompare(b.name))
 
 // Generate notice text
 let text='This software includes the following third-party dependencies:\n\n'
 text+='═'.repeat(80)+'\n\n'
 
 for(const pkg of unique){
  text+=`${pkg.name} v${pkg.version}\n`
  text+=`License: ${pkg.license}\n`
  if(pkg.licenseText){
   text+='\n'+pkg.licenseText.trim()+'\n'
  }
  text+='\n'+'-'.repeat(80)+'\n\n'
 }
 
 await writeFile(outputPath,text,'utf8')
 console.log(`Generated THIRD_PARTY_NOTICES.txt with ${unique.length} packages`)
}

// Run if called directly
if(process.argv[1]===fileURLToPath(import.meta.url)){
 const outputPath=process.argv[2]??join(root,'app','build','THIRD_PARTY_NOTICES.txt')
 await generateNotices(outputPath)
}
