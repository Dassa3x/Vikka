import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import DemoSetPassword from './DemoSetPassword'
import './index.css'

// The operator tool for setting a campus-demo password is reached only by its
// own path (#/set-demo-password). The app's own routes are page names, so this
// cannot collide with them, and nothing in the interface links to it.
const isDemoPasswordTool = window.location.hash.startsWith('#/set-demo-password')

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {isDemoPasswordTool ? <DemoSetPassword /> : <App />}
  </React.StrictMode>,
)
