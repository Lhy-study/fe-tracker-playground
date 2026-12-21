import { Navigate, Route, Routes } from 'react-router-dom';
import { Layout } from './components/Layout';
import { CartPage } from './pages/CartPage';
import { DetailPage } from './pages/DetailPage';
import { HomePage } from './pages/HomePage';
import { LabPage } from './pages/LabPage';

export default function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<HomePage />} />
        <Route path="goods/:id" element={<DetailPage />} />
        <Route path="cart" element={<CartPage />} />
        <Route path="lab" element={<LabPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
