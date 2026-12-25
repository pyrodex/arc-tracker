import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import Layout from './components/Layout';
import Dashboard from './pages/Dashboard';
import Characters from './pages/Characters';
import Blueprints from './pages/Blueprints';
import Stencils from './pages/Stencils';
import ArcParts from './pages/ArcParts';
import Amplification from './pages/Amplification';
import Workshop from './pages/Workshop';
import Outpost from './pages/Outpost';
import Loadouts from './pages/Loadouts';
import Reports from './pages/Reports';

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Layout />}>
          <Route index element={<Dashboard />} />
          <Route path="characters" element={<Characters />} />
          <Route path="blueprints" element={<Blueprints />} />
          <Route path="stencils" element={<Stencils />} />
          <Route path="arc-parts" element={<ArcParts />} />
          <Route path="amplification" element={<Amplification />} />
          <Route path="workshop" element={<Workshop />} />
          <Route path="outpost" element={<Outpost />} />
          <Route path="loadouts" element={<Loadouts />} />
          <Route path="reports" element={<Reports />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}
