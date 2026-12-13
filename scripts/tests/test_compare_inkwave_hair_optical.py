import importlib.util
import tempfile
import unittest
from pathlib import Path

import numpy as np
from PIL import Image,ImageDraw

module_path = Path(__file__).resolve().parents[1] / "compare-inkwave-hair-optical.py"
spec = importlib.util.spec_from_file_location("hair_comparison", module_path)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
similarity, select_rgb, silhouette_stats, lobe_profile, mask_image, compare = (
    module.similarity, module.select_rgb, module.silhouette_stats, module.lobe_profile,
    module.mask_image, module.compare,
)


class OpticalToolTests(unittest.TestCase):
    def test_uniform_registration(self):
        src=np.array([[10,11],[20,11],[17,17]])
        theta=.23
        A=1.25*np.array([[np.cos(theta),-np.sin(theta)],[np.sin(theta),np.cos(theta)]])
        t=np.array([12,-7])
        B,q=similarity(src,src@A.T+t)
        np.testing.assert_allclose(B,A,atol=1e-13)
        np.testing.assert_allclose(q,t,atol=1e-13)
        self.assertGreater(np.linalg.det(B),0)

    def test_signed_rgb_no_uint_wraparound(self):
        a=np.array([[[0,200,10],[255,0,0]]],np.uint8)
        np.testing.assert_array_equal(select_rgb(a,{"g-r":[25,None]}),[[True,False]])

    def test_profile_flare_and_taper(self):
        im=Image.new('L',(160,160))
        d=ImageDraw.Draw(im)
        d.polygon([(48,45),(39,48),(36,75),(21,120),(9,133),(15,140),(28,135),(42,115),(49,82)],fill=255)
        a=np.asarray(im)>0
        p=silhouette_stats(a,[80,40],100,-1)
        q=silhouette_stats(a[:,::-1],[79,40],100,1)
        for k in ["lower_center_flare_25_to_82","reach_from_anchor","tip_taper_82_to_97"]:
            self.assertAlmostEqual(p[k],q[k],places=9)
        self.assertGreater(p["lower_center_flare_25_to_82"],.1)
        self.assertGreater(p["tip_taper_82_to_97"],.05)
        self.assertAlmostEqual(p["reach_from_anchor"],1.0)
        self.assertAlmostEqual(p["max_outward"],.71)

    def test_seed_polygon_and_empty_mask_guard(self):
        p=Image.new('RGB',(64,64),'black')
        d=ImageDraw.Draw(p)
        d.rectangle((13,13,20,20), fill="#35f236")
        d.rectangle((32,32,60,60), fill="#40f740")
        rule={"any_rgb":[{"g-r":[15,None]}],"seeds":[[16,16]],"minimum_area":5}
        m=mask_image(p,rule,Path())
        self.assertEqual(m.sum(),64)
        with self.assertRaisesRegex(ValueError,"seed not found"):
            mask_image(p,{**rule,"seeds":[[25,25]]},Path())

    def test_external_rendered_mask_and_crop(self):
        with tempfile.TemporaryDirectory() as tmp:
            p=Path(tmp)
            im=Image.new('L',(64,64))
            ImageDraw.Draw(im).rectangle((13,13,16,16),fill=255)
            im.save(p/'id.png')
            roi=Image.new('RGB',(24,24))
            m=mask_image(roi,{"mask_image":"id.png","mask_crop":[7,7,31,31]},p)
            self.assertEqual(m.sum(),16)
            self.assertTrue(m[6,6])
            self.assertFalse(m[5,6])
            with self.assertRaisesRegex(ValueError,"mismatch"):
                mask_image(roi,{"mask_image":"id.png"},p)
            with self.assertRaisesRegex(ValueError,"outside"):
                mask_image(roi,{"mask_image":"id.png","mask_crop":[50,50,74,74]},p)
            with self.assertRaisesRegex(ValueError,"either mask_image or any_rgb"):
                mask_image(roi,{"mask_image":"id.png","any_rgb":[{"g-r":[15,None]}]},p)
            with self.assertRaisesRegex(ValueError,"mask_crop requires mask_image"):
                mask_image(roi,{"any_rgb":[{"g-r":[15,None]}],"mask_crop":[7,7,31,31]},p)
            with self.assertRaisesRegex(ValueError,"four finite numbers"):
                mask_image(roi,{"mask_image":"id.png","mask_crop":[7,7,31]},p)
            # Fractional boxes inside the image are rounded like Pillow does.
            # 7.75 rounds to 8 (truncation would give 7), so the square starts one pixel earlier.
            fractional=mask_image(roi,{"mask_image":"id.png","mask_crop":[7.75,7.75,31.75,31.75]},p)
            self.assertEqual(fractional.sum(),16)
            self.assertTrue(fractional[5,5])
            self.assertFalse(fractional[4,5])
            self.assertFalse(fractional[9,9])

    def test_lobe_independent_bottom_envelope(self):
        p=np.zeros((100,100),bool)
        p[20:52,20:80]=True
        p[51:63,33:42]=True;p[51:65,56:64]=True
        l=lobe_profile(p,[49,48],50,[-.4,.4])
        self.assertAlmostEqual(l["bottom_relief_range"],.26)

    def test_mask_comparison_not_emitted_if_pose_unmatched(self):
        with tempfile.TemporaryDirectory() as tmp:
            p=Path(tmp)
            im=Image.new('RGB',(64,64))
            ImageDraw.Draw(im).rectangle((13,13,20,28),fill="#47ff47")
            im.save(p/'example.png')
            a={"image":"example.png","label":"a","landmarks":{"x":[8,10],"y":[28,10],"nose":[15,15]},
               "masks":{"left":{"any_rgb":[{"g-r":[20,None]}]}}}
            b={**a,"label":"b", "landmarks":{**a["landmarks"],"nose":[15,19]}}
            v={"view":"x","align_landmarks":["x","y"],"frames":[a,b], "projection_comparable":False}
            r=compare({"views":[v]},p)["views"][0]
            self.assertFalse(r["pairwise_vs_reference"])
            self.assertAlmostEqual(r["images"][1]["registration"]["held_out_landmark_error"]["nose"],.2)
            del v["projection_comparable"]
            r=compare({"views":[v]},p)["views"][0]
            self.assertAlmostEqual(r["pairwise_vs_reference"][0]["parts"]["left"]["silhouette_projection_iou_non_parity"],1)
            # Degenerate alignment landmarks fail with a ValueError, not an IndexError or a division by zero.
            for fit,lm in ((["x"],a["landmarks"]),(["x","y","nose"],{**a["landmarks"],"y":[8,10]})):
                bad={**a,"landmarks":lm}
                with self.assertRaisesRegex(ValueError,"landmarks"):
                    compare({"views":[{"view":"x","align_landmarks":fit,"frames":[bad,{**bad,"label":"b"}]}]},p)

if __name__=='__main__':
    unittest.main()
