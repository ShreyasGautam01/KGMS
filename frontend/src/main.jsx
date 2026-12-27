import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App.jsx'
import ErrorBoundary from './components/ErrorBoundary'
import './index.css'
import { Toaster } from 'react-hot-toast'

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
    <Toaster
      position="bottom-right"
      toastOptions={{
        duration: 2500,
        style: {
          background: '#18181b',
          color: '#fafafa',
          border: '1px solid rgba(63,63,70,0.5)',
          borderRadius: '8px',
          fontSize: '13px',
          fontFamily: 'Inter, sans-serif',
        },
      }}
    />
  </React.StrictMode>,
)
