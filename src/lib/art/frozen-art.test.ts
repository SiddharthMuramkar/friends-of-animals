import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

/**
 * The founder's first illustrations never change. art.test.ts only compares
 * a file with art.json, so replacing both would pass; these hashes are
 * written down here instead. New art gets new files.
 */
const FROZEN: Readonly<Record<string, string>> = {
  "chain/chain-create.webp":
    "bb8bee82b1db9bacda3be6fa31081ad17e41b66d5bcf2c541004f70ef00b6e94",
  "chain/chain-street.webp":
    "8e72e0043f1dbfc55b382883e03d5487e01f3ed8ca9775c1af43a1a79072246a",
  "chain/chain-wall.webp":
    "3287f335fc183b302cbc7120a5d52f9729c3f0cb8d228fdb6f0084d8976c72fd",
  "covers/cover-rukmini-devi.webp":
    "2e55fbe76ea874122624a71622176860c703513de17dbf8f3b7481ee92aa5e84",
  "covers/cover-stork.webp":
    "badeeef50d179b60d72ff5dcda06bd83c002e389159d4b5b96c2e091cb6085f6",
  "stickers/crow-envelope.webp":
    "e5816424cac22d021f418334e3d3cab09bcbf26a0f1668b158cec934bf53c3a2",
  "doors/door-home.webp":
    "a5b8803fa5a6edbe42044455cba7c0b47ef59cb5af903ed262b064491ff85cca",
  "doors/door-school.webp":
    "bbac87b9e19f4de87991fe3315d770b75ff59a67ad5bd0eb0ae8f85446d7a3d3",
  "gallery/gallery-craft.webp":
    "61dad94d747f0afa9b41e772af97a3f61533f25a66b5e73178ed017e17e0d6f2",
  "gallery/gallery-drawing.webp":
    "5756552c6c74f0200db13e82b3b457cff6be038583affaf155d7da0fabcd855f",
  "gallery/gallery-painting.webp":
    "7ab85c5e13e996acee2284cb20e98d979c96e439fba23e66fe14cc2f7e38f6f9",
  "gallery/gallery-photo.webp":
    "90f5b6effa66111a2de2bb50531633287b1bac9faeb07fceacf4114e6923303e",
  "living/living-cat.webp":
    "1289003ee3c535053880da7aabb74edd900295cee7ce7b1f46d6c646b00bb0f4",
  "living/living-dog.webp":
    "f47fd85a44af28061071ace97d4e88a12484acbc61529235f24f8b76917c1080",
  "living/living-sparrow.webp":
    "58ceda2ad055368e31e7ce0a268952a8568f6ed290c751423cb25a349607dd81",
  "portraits/portrait-cow.webp":
    "18571a717f4687dc7ca96c04e8bb8b2379ae6a22c549f95e98c49ef1fd93b47a",
  "portraits/portrait-house-sparrow.webp":
    "94b926816b2ded9cedf0b2d6770440fba7d7459056a448f7c871f0bf20858511",
  "portraits/portrait-indie-dog.webp":
    "938c2b6d5a7ccd5ffbef273f54ca65a55b4e296634a529c7d39f3712ac175073",
  "portraits/portrait-rock-pigeon.webp":
    "3e18ec2bcf9c1e20e05614a258b5540f91c5657393efc1e2861a9993afc71e9e",
  "portraits/portrait-street-cat.webp":
    "3a188743ed647faa1c0069a314b9637e9e429d9df81bb4bd2c8b292d26e716d2",
  "scenes/scene-street-neighbours.webp":
    "5e06f12c758b62e7fb36a6e391ae6f7b900b19ab14d296fa545c2585b3d99b33",
  "seasons/season-apr.webp":
    "b9d40d2a86ca5ac5c2c2baaf1c0235e10fa9bb6c3a2509d03a08f2bf83320546",
  "seasons/season-aug.webp":
    "3e3be857d6c8aeeff72d662ce058f274c2af73e3dae031f5278514f22c1a7421",
  "seasons/season-dec.webp":
    "cc5f280e85708c844ab63d07502dd26cba5d81e6b305a72b0d7b0f8412108701",
  "seasons/season-feb.webp":
    "856bb7142226f464c6d5e4d052261fb969a23b625cfc87744e7ea1c4be6d6ac6",
  "seasons/season-jan.webp":
    "df6ab4f1dabd9bf3ff3573ca02ef80334d8c2ad92741d87fb85191c3b0f39b39",
  "seasons/season-jul.webp":
    "f488aad741441488ca92cf3c2b0ad5aaba4154b01d90db77d65a09793cf7503e",
  "seasons/season-jun.webp":
    "485f9fea3988b15cb13848834450ed9f6bf184e5372407f9cdfcd31e3c1a7fef",
  "seasons/season-mar.webp":
    "858032a9a53c8889100d119447dda1c8ae18f85fa0ebfa772b955ae05fb255c0",
  "seasons/season-may.webp":
    "fca4dc4865b4258d8a883c7e738a4b08aa3460507d6c8866c86a4f57a18ef376",
  "seasons/season-nov.webp":
    "efeb68ddfdee910f12948b871b9264946440398ce9a910b9ef9caf6e6acb5524",
  "seasons/season-oct.webp":
    "ad2eda8d8cc5e49e961cf98d96d0c3c655bbc3dd6d91c6bc6e2c9da1c8979ab1",
  "seasons/season-sep.webp":
    "64b0a19089f8b2590cec1aa8df565262fe5b8dd5b6d6dcc4ac98ae6eed35d037",
  "stickers/sticker-adoption-friends.webp":
    "b9fefd773fec6c625a46313d94a8becfb5c4bc45f2db97ff3018dbafbdb099a1",
  "stickers/sticker-common-myna.webp":
    "7b5a0f4a671daecfcf68bfdc2d9dc76b5491404ca6cc2917e7d9e8b17e455f18",
  "stickers/sticker-diya.webp":
    "c82a8e9806fd9af378a5ec1cc1d183d73dc085ad97016fe854703db6d3a0437d",
  "stickers/sticker-kitten.webp":
    "94d2409b419a40adfe8299394faa459def4586fe4f6bf785d56fe8ca0116965b",
  "stickers/sticker-marigold.webp":
    "247e679b8bac923ad3dbb4609fccde3fb5a493d0b7e07676dc1437a6a958c123",
  "stickers/sticker-palm-squirrel.webp":
    "918b75843b27ba24305dfe7a7863b3224d36cdb5cab905898a131d265c4e40c5",
  "stickers/sticker-puppy.webp":
    "76d7b63d2047effbb10112cc20952d1e1cc9dbfbef833bb7dc85d06fd9be6845",
  "stickers/sticker-sketchbook.webp":
    "f08f51c99ac363e542786b56bc6eb000f3a81e69a4ea39ffbdb4203a55bc422e",
  "stickers/sticker-sparrow-bowl.webp":
    "d03c4b23435030ba4f3f499efbf7efb0393df0ed13761583039c17815f5016c8",
  "waiting/wait-calendar-pup.webp":
    "628b29399fadab199000c1e914295454487555da91797d2015299392a6df9735",
  "waiting/wait-horizon-myna.webp":
    "ef90f5d25e24e67a4d5055ba6ec2506b2c19f5bcf8c0a975f1b512e3b6b0435c",
  "waiting/wait-mailbox-cat.webp":
    "9198d3f645ccddd863731455ff557a98196854e732aaecd46425a26de41df7d4",
};

describe("the first 45 illustrations", () => {
  it("are all listed", () => {
    expect(Object.keys(FROZEN)).toHaveLength(45);
  });

  it.each(Object.entries(FROZEN))("%s is unchanged", (file, sha256) => {
    const bytes = readFileSync(
      path.join(process.cwd(), "src/assets/site-art", file)
    );
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(sha256);
  });
});
