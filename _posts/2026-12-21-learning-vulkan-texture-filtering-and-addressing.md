---
title: "Episode 26: Vulkan Texture Sampling — Filters and Address Modes"
date: 2026-12-21 16:00:00 +0900
categories: [Vulkan]
tags: [vulkan, textures, filtering, anisotropic-filtering, samplers, c++]
description: "Compare nearest, bilinear, and bicubic sampling, see why angled surfaces need anisotropic filtering, and choose what happens at the edges of a texture."
---

In [Episode 25]({% post_url 2026-12-21-learning-vulkan-image-samplers %}), we put a photograph on a rotating rectangle. We chose **linear filtering** and **clamp to edge**, but didn't spend much time on those choices. This time, let's see what happens when we change them.

The image has a fixed resolution. A 512 × 512 texture stores the same number of **texels** whether the camera is right next to the object or far away. What changes is how much screen space the surface covers. Up close, many screen pixels can fall within one texel. Far away, one screen pixel can cover many texels. The UVs keep the picture attached to the surface as the camera moves.

A **sampler** doesn't resize or rewrite the stored image. It decides which color to return when the shader asks for a sample. Two settings answer different questions:

- **Filtering:** How should neighboring texels contribute to this color?
- **Addressing:** What should happen when a lookup reaches beyond an edge of the image?

The Vulkan-Hpp examples below build on [sample 22, `22_image_sampler`](https://github.com/will-hcau/The_Journey_of_Learning_Vulkan/tree/main/src/basic/22_image_sampler). They show alternative settings, not changes to the sample itself.

## 1. From one texel to sixteen

Each diagram starts with the same **4 × 4** texture on the left. Instead of using RGB colors for the arithmetic, each texel has a simple value from **1 to 4**. On the right, we sample at the center of every cell in an **8 × 8** output, doubling the width and height. Every cell shows its calculated value, rounded to at most two decimal places. The gold outlines mark the same output cell in all three diagrams and the source texels each filter uses. The examples use **clamp to edge** and compare filters **within one mip level**.

### Nearest neighbor: Pick one texel

Find the texel whose center is closest to the lookup and return its value. In the highlighted cell, that's **2**. At this exact 2× scale, each source value fills a **2 × 2 block** in the result, with no new values in between.

![Nearest filtering doubles a labeled 4 by 4 grid to 8 by 8, repeating each source value in a two-by-two output block.]({{ '/assets/img/vulkan-sampling-nearest.svg' | relative_url }}){: width="840" height="560" .w-100 }

**Good for:** Pixel art or other images where you want hard texel boundaries and exact stored colors. Only one texel contributes within the selected mip level.

**Trade-off:** Magnification looks blocky. When a detailed texture gets small, picking one texel at a time can make thin features disappear or flicker as the camera moves.

### Bilinear: Blend the four neighbors

The lookup falls between two texel centers horizontally and two vertically. **Bilinear filtering** uses the resulting 2 × 2 neighborhood. First blend the two texels in each row horizontally, then blend those two row results vertically. The nearer texels have more influence.

![Bilinear filtering doubles the same grid to 8 by 8, with blended values in every cell and 2.44 at the highlighted lookup.]({{ '/assets/img/vulkan-sampling-bilinear.svg' | relative_url }}){: width="840" height="560" .w-100 }

The highlighted lookup falls a quarter of the way from left to right and three quarters of the way from top to bottom. The top row blends 2 and 3 to give 2.25; the bottom row blends 2 and 4 to give 2.50. Take 25% of the top result and 75% of the bottom result, and you get **2.44** after rounding.

**Good for:** A simple, smooth default for photos and most surface textures. This is what we used in sample 22.

**Trade-off:** Hard edges become softer. Four neighbors still won't cover the full area when one screen pixel represents a large patch of the original texture.

### Bicubic: Use a wider, weighted neighborhood

**Bicubic filtering** looks at a 4 × 4 group around the lookup. It uses four distance-dependent **cubic weights** along each axis. One way to picture it is four cubic blends across the rows, followed by a cubic blend of those four row results down the columns. It's not a simple average of sixteen texels. The example uses a **Catmull–Rom** kernel, giving **2.4** at the highlighted cell. Notice that some cells go below 1 or above 4: cubic weights can overshoot the source range.

![Bicubic filtering shows all sixteen contributing source values and an 8 by 8 grid containing the calculated results, including some values outside 1 to 4.]({{ '/assets/img/vulkan-sampling-bicubic.svg' | relative_url }}){: width="840" height="560" .w-100 }

**Good for:** Magnification where you want smoother transitions or a sharper-looking reconstruction than bilinear, depending on the **cubic kernel**, the rule that determines the weights.

**Trade-off:** More texels contribute, so the filter can cost more. Some kernels overshoot near sharp edges and leave a bright or dark halo. A wider neighborhood is still not a substitute for proper minification.

### Choose a filter in Vulkan

Sample 22 sets `magFilter` and `minFilter` to `vk::Filter::eLinear`. For a nearest-neighbor comparison, set both to `vk::Filter::eNearest`. Changing both keeps the comparison simple for the sample's single mip level.

For hardware bicubic filtering, first check and enable the [`VK_EXT_filter_cubic` device extension](https://docs.vulkan.org/refpages/latest/refpages/source/VK_EXT_filter_cubic.html), and check cubic support for the image format and view type you're using. Keep linear filtering as a fallback. If supported, you can copy the sample's sampler settings and change the filters before creating the sampler:

~~~cpp
auto cubicInfo = samplerInfo;
cubicInfo.magFilter = vk::Filter::eCubicEXT;
cubicInfo.minFilter = vk::Filter::eCubicEXT;
cubicInfo.anisotropyEnable = vk::False;
~~~

Vulkan does not allow anisotropy on a sampler that uses cubic filtering for either filter. The [sampler reference](https://docs.vulkan.org/refpages/latest/refpages/source/VkSamplerCreateInfo.html) lists the restriction, and the [sampling chapter](https://docs.vulkan.org/spec/latest/chapters/textures.html#textures-texel-filtering) describes the filters.

## 2. Why a distant floor loses detail

If one screen pixel covers many original texels, grabbing just one or four can miss most of what lies under it. On a checkerboard, for example, small changes in the camera can make a lookup jump from a dark square to a light one. The resulting shimmer is a form of **aliasing**.

A first fix is **mipmaps**: store smaller, already filtered versions of the texture. Then the sampler can select a smaller level when the surface occupies less screen space. With linear filtering inside each mip and linear blending between mip levels, you get what's commonly called **trilinear filtering**. That works well when the pixel covers roughly the same width and height in texture space.

A floor viewed at an angle is harder. The patch of texture covered by one screen pixel is its **footprint**. At a shallow angle that footprint can be **long and narrow**: a lot of distance along the floor, but not much across it. If the GPU uses a coarse mip to smooth the long direction, it also blurs detail across the narrow direction. The floor can look blurry even where there are enough screen pixels to show that crosswise detail.

![The checkerboard comparison shows sharper detail with anisotropic filtering. In the worked example below it, a coarse 8-by-8 average returns 7, while four 2-by-2 samples confined to the dashed 8-by-2 footprint average to 4.]({{ '/assets/img/vulkan-sampling-anisotropic-footprint-example.svg' | relative_url }}){: width="840" height="1005" .w-100 }

The bottom half follows **one screen pixel**. In both grids, the same dashed 8 × 2 strip is the part of the texture that pixel should cover. The numbers are simple stand-ins for color values.

- **Isotropic:** A coarse mip averages an 8 × 8 square in this example. It covers the strip, but also includes 48 brighter texels above and below it, which pull the output up to **7**.
- **Anisotropic:** Four finer 2 × 2 samples line up **along the strip**. Their values are 2, 6, 2, and 6. Combining them gives **4** without blending in those brighter neighbors.

Both paths produce **one output color**. The four samples are texture lookups, not four screen pixels. The [Vulkan specification](https://docs.vulkan.org/spec/latest/chapters/textures.html#textures-texel-anisotropic-filtering) leaves the exact sampling strategy to the GPU implementation; the numbers here just illustrate why the shape matters.

The point isn't that distant objects always need anisotropy. **Distance makes the footprint larger; a shallow viewing angle makes it uneven.** Anisotropy helps most with uneven footprints on surfaces like floors and roads. It can cost additional texture work and won't recover detail that the source image never contained.

### Enable anisotropic filtering in Vulkan

There are two switches: one on the **logical device** and one on the **sampler**.

**1. Check and enable the device feature.** Sample 22 already passes a `vk::PhysicalDeviceFeatures2` chain into device creation. In `src/device.cpp`, you could set the core feature on that same chain **before creating the logical device**:

~~~cpp
const auto supportedFeatures = _physicalDevice.getFeatures();
const bool useAnisotropy = supportedFeatures.samplerAnisotropy == vk::True;
features.get<vk::PhysicalDeviceFeatures2>().features.samplerAnisotropy =
    useAnisotropy ? vk::True : vk::False;
~~~

Here, `features` is the existing chain. Pass the resulting enabled flag to the code that creates the sampler. Support on the physical device alone isn't enough: the feature must also be enabled on the logical device.

**2. Configure the sampler.** This example assumes that the texture already has `mipLevels` populated mip levels and that the image view exposes them. Keep linear filtering, use the enabled flag, and cap the requested anisotropy at the device's limit:

~~~cpp
const float limit = device.physicalDevice().getProperties().limits.maxSamplerAnisotropy;
const vk::SamplerCreateInfo samplerInfo{
    .magFilter = vk::Filter::eLinear,
    .minFilter = vk::Filter::eLinear,
    .mipmapMode = vk::SamplerMipmapMode::eLinear,
    .addressModeU = vk::SamplerAddressMode::eClampToEdge,
    .addressModeV = vk::SamplerAddressMode::eClampToEdge,
    .addressModeW = vk::SamplerAddressMode::eClampToEdge,
    .anisotropyEnable = useAnisotropy ? vk::True : vk::False,
    .maxAnisotropy = useAnisotropy ? std::min(8.0F, limit) : 1.0F,
    .maxLod = static_cast<float>(mipLevels - 1)};
_sampler = vk::raii::Sampler(device.logicalDevice(), samplerInfo);
~~~

`std::min` comes from `<algorithm>`. If the feature isn't available, this falls back to filtering without anisotropy. A cap of 8 bounds the requested anisotropy; it doesn't promise exactly eight taps per lookup. Also note that **enabling anisotropy doesn't create mipmaps**. Sample 22 still uploads one level. For a mipmapped version, you'd need to generate or load the additional levels and make them available through the view.

## 3. What if a UV is outside the image?

Suppose you want a brick texture to tile across a large wall. You can give the wall UVs from 0 to 4 instead of 0 to 1. The **address mode** determines how those out-of-range coordinates are handled. This is a coordinate transformation for the lookup, not a change to the texture's saved pixels. Vulkan applies the rule separately along each axis.

The comparison uses a lighthouse-and-sailboat illustration, with **both U and V running from 0 to 2**. The dashed square at the upper left of each panel marks the original 0-to-1 region. Follow the lighthouse and sailboat to the right and downward: their positions show exactly where the image repeats or flips.

![Four panels compare how a lighthouse-and-sailboat texture repeats, mirrors on both axes, stretches its edge colors, or fills the out-of-range area with black. A dashed outline marks the original image.]({{ '/assets/img/vulkan-sampling-address-modes.svg' | relative_url }}){: width="840" height="998" .w-100 }

### Repeat

Think of it as keeping the fractional part of U: **1.25 wraps to 0.25**. Each tile has the same orientation.

**Good for:** Reusing a tileable image across a large surface, such as bricks, cloth, or terrain. **Trade-off:** If opposite edges don't match, the join can show a visible seam.

### Mirrored repeat

Every other tile is flipped, so **1.25 reflects back to 0.75**. The edge of one tile meets a reflection of that same edge in the next tile.

**Good for:** Avoiding the sudden color jump that can happen when different edges meet. **Trade-off:** The mirroring can still be obvious; text or other directional details will be backward on alternate tiles.

### Clamp to edge

Once U passes 1, the lookup continues using the **rightmost edge texels** instead of wrapping. The same happens on the left for U below 0. This is what sample 22 uses for its photograph.

**Good for:** Photos and other non-tiling images. Linear filtering near an edge won't pull in a color from the opposite side. **Trade-off:** If UVs go far past an edge, the last row or column can stretch into long streaks.

### Clamp to border

Outside the image, out-of-range texels contribute the sampler's **border color** rather than the nearest edge color. With linear filtering, a lookup near the boundary can blend an edge texel with the border.

**Good for:** Decals or masks that need a known color outside their bounds, such as transparent black. **Trade-off:** A contrasting border can create a fringe at the edge. A transparent border supplies alpha, but it doesn't enable blending on its own.

### Set the address modes in Vulkan

For a 2D texture, **U** is horizontal and **V** is vertical; **W** isn't used. Here the texture repeats horizontally and uses transparent black beyond its vertical edges:

~~~cpp
const vk::SamplerCreateInfo samplerInfo{
    .magFilter = vk::Filter::eLinear,
    .minFilter = vk::Filter::eLinear,
    .mipmapMode = vk::SamplerMipmapMode::eNearest,
    .addressModeU = vk::SamplerAddressMode::eRepeat,
    .addressModeV = vk::SamplerAddressMode::eClampToBorder,
    .addressModeW = vk::SamplerAddressMode::eClampToEdge,
    .borderColor = vk::BorderColor::eFloatTransparentBlack};
_sampler = vk::raii::Sampler(device.logicalDevice(), samplerInfo);
~~~

Use `eMirroredRepeat` to flip alternate tiles or `eClampToEdge` to extend the last texel. `borderColor` matters only where you use `eClampToBorder`. These are four **common** modes; Vulkan also defines an extra mirror-clamp-to-edge mode with its own support requirements. See the [Vulkan address mode reference](https://docs.vulkan.org/refpages/latest/refpages/source/VkSamplerAddressMode.html).

## What I would start with

For a single photo like the one in sample 22, use **linear filtering with clamp to edge**. For tileable surfaces that recede into the distance, start with **mipmaps and repeat**, then try **anisotropic filtering** if you lose detail at an angle. Use **nearest** when you want crisp texel boundaries on purpose, and try **bicubic** when magnification quality matters and the device supports it.

In every case, the texture stays the same. The sampler changes **how we read it**.
