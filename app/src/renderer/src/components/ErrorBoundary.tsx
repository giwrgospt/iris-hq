import {Component,type ReactNode} from 'react'
import {useLang} from '../i18n'

function Txt({k,label}:{k:string;label?:string}){const {t}=useLang();return <>{t(k,{label:label??''})}</>}

type Props = {label:string;onClose?:()=>void;children:ReactNode}
type State = {error:Error|null}

export default class ErrorBoundary extends Component<Props,State>{
 state:State={error:null}

 static getDerivedStateFromError(error:Error):State{
  return {error}
 }

 componentDidCatch(error:Error,info:React.ErrorInfo){
  console.error(`[ErrorBoundary: ${this.props.label}]`,error,info.componentStack)
 }

 render(){
  if(this.state.error){
   const card=<div className="panel" role="alert" style={{maxWidth:520,margin:'40px auto'}}>
    <h2 style={{marginBottom:14}}><Txt k="err.wrong" label={this.props.label}/></h2>
    <code style={{display:'block',padding:10,background:'#0d0a16',border:'1px solid var(--border)',borderRadius:4,marginBottom:14,wordBreak:'break-word'}}>
     {this.state.error.message}
    </code>
    <div style={{display:'flex',gap:8,justifyContent:'flex-end'}}>
     <button onClick={()=>this.setState({error:null})}>{<Txt k="err.retry"/>}</button>
     {this.props.onClose&&<button onClick={this.props.onClose}>{<Txt k="err.close"/>}</button>}
    </div>
   </div>
   // With onClose we are inside a modal context: show the card as an overlay so it is visible.
   return this.props.onClose?<div className="backdrop" onClick={this.props.onClose}><div onClick={e=>e.stopPropagation()}>{card}</div></div>:card
  }
  return this.props.children
 }
}
