import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'

function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  )
}

function HomePage() {
  return (
    <main className="app-shell">
      <h1>Connect Device</h1>
      <p>管理台页面开发中。</p>
    </main>
  )
}

export default App
