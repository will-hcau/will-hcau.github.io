---
title: "Episode 25: Vulkan Image Views and Samplers — Put a Texture on a Rectangle"
date: 2026-12-21 00:00:00 +0900
categories: [Vulkan]
tags: [vulkan, textures, image-views, samplers, descriptors, c++]
description: "Connect an uploaded image to the fragment shader with an image view, a sampler, and texture coordinates."
image:
  path: /assets/img/vulkan-image-sampler.gif
  alt: A square panel textured with a sculpture photograph rotates against a nearly black background.
---

In [Episode 24]({% post_url 2026-12-19-learning-vulkan-images %}), sample 21 copied the decoded JPEG pixels through a **staging buffer** into a **Vulkan image**. The image was ready to sample, but sample 21's fragment shader didn't sample it: it still returned interpolated vertex colors. In sample 22, we'll keep the RGB values and add the **texture coordinates** and **descriptor** the shader needs to sample the image.

Let's make that connection in [sample 22, `22_image_sampler`](https://github.com/will-hcau/The_Journey_of_Learning_Vulkan/tree/main/src/basic/22_image_sampler). I followed the Vulkan tutorial's [Image view and sampler](https://docs.vulkan.org/tutorial/latest/06_Texture_mapping/01_Image_view_and_sampler.html) and [Combined image sampler](https://docs.vulkan.org/tutorial/latest/06_Texture_mapping/02_Combined_image_sampler.html) chapters, but the code below is from our sample.

## 1. An image holds the data; an image view describes what we see

An **image** is the resource backed by the memory that contains our texels. A **texel** is a pixel in a texture, not necessarily a pixel on the screen. An **image view** tells Vulkan which part of the image to expose and how to interpret it. The shader accesses the image through this view rather than through the raw image handle.

Why keep them separate? A single image can contain multiple **mip levels** (smaller versions of the same picture) or **array layers**. Different views can expose different parts of that image without copying its texels. We upload the JPEG into a Vulkan image with one mip level and one array layer, so this view covers the whole image. We used the same idea for [swap-chain image views]({% post_url 2026-09-23-learning-vulkan-image-views %}); this time the shader reads from the view instead of rendering into it.

In `src/textureImage.cpp`, `TextureImage` creates the view after uploading the image:

~~~cpp
const vk::ImageViewCreateInfo viewInfo{
    .image = *_image,
    .viewType = vk::ImageViewType::e2D,
    .format = _format,
    .subresourceRange = {.aspectMask = vk::ImageAspectFlagBits::eColor, .levelCount = 1, .layerCount = 1}};
_view = vk::raii::ImageView(device.logicalDevice(), viewInfo);
~~~

The constructor takes the **logical device** that owns the image and **`viewInfo`**, which describes the view:

| Field | What we tell Vulkan |
| --- | --- |
| `image` | Use the image we just uploaded. `*_image` gets the Vulkan handle from the RAII wrapper. |
| `viewType` | Treat it as a 2D image. |
| `format` | Interpret the texels using the same format we chose for the image, such as sRGB RGBA. |
| `subresourceRange` | Expose **color** data, one mip level, and one array layer. The omitted `baseMipLevel` and `baseArrayLayer` default to zero, so we start at the first of each. |

We also leave the channel mapping at its default: red stays red, green stays green, and so on. Creating a view neither copies the image nor changes its layout.

## 2. A sampler decides how to read a color

The texture has its own size, and the panel can cover more or fewer pixels in the **render target** as it rotates. A spot on the panel might fall between texels instead of lining up exactly with one. A **sampler** tells the GPU how to turn that spot into a color.

**Nearest filtering** picks the closest texel and can give a blocky look. **Linear filtering** blends neighboring texels for a smoother result. The sample uses linear filtering. Imagine drawing a 2×2 texture on a panel that covers 200×200 screen pixels. The image still stores only four texels. The sampler computes a color for each lookup; that color goes to the render target, not back into the texture. We'll look at filtering in more detail next time.

In the same `TextureImage` constructor:

~~~cpp
const vk::SamplerCreateInfo samplerInfo{
    .magFilter = vk::Filter::eLinear,
    .minFilter = vk::Filter::eLinear,
    .mipmapMode = vk::SamplerMipmapMode::eNearest,
    .addressModeU = vk::SamplerAddressMode::eClampToEdge,
    .addressModeV = vk::SamplerAddressMode::eClampToEdge,
    .addressModeW = vk::SamplerAddressMode::eClampToEdge};
_sampler = vk::raii::Sampler(device.logicalDevice(), samplerInfo);
~~~

Again, the first argument is the **logical device**. The second, **`samplerInfo`**, holds the sampling rules:

| Field | What it controls |
| --- | --- |
| `magFilter` | How to read the texture when it's **magnified**, such as when a small image fills a large panel. |
| `minFilter` | How to read the texture when it's **minified**, such as when the panel looks small or is viewed at an angle. |
| `mipmapMode` | How to select or blend **mip levels**. `eNearest` doesn't blend between levels, and this image only has one. It doesn't change the linear filtering *within* that level. |
| `addressModeU`, `addressModeV`, `addressModeW` | What happens outside the texture along each axis. `eClampToEdge` extends the edge color rather than repeating the image. A 2D texture uses **U** and **V**; we set the same rule for **W**, though it isn't used here. |

The omitted settings leave **normalized coordinates** enabled and **anisotropic filtering** disabled. The sampler also leaves `maxLod` at zero, keeping lookups at the base mip level. In Vulkan this selects `magFilter`; both filters are set to linear here, so the sample still uses linear filtering whether the panel is large or small. See the [Vulkan sampler reference](https://docs.vulkan.org/refpages/latest/refpages/source/VkSamplerCreateInfo.html).

The image format must support linear sampling. `TextureImage` checks for that support before using the format, in addition to checking regular sampling and transfer support.

## 3. Put the view and sampler in a descriptor

In [Episode 23]({% post_url 2026-12-10-learning-vulkan-descriptors-and-uniform-buffers %}), we used a **descriptor** to tell the **vertex shader** where to read its model, view, and projection matrices. That's the same idea here. The difference is that we're telling the **fragment shader** where to sample its colors.

Sample 21 only needed the uniform-buffer binding for its matrices. Sample 22 keeps that binding and adds a second one for the texture:

| Binding in set 0 | Descriptor type | Shader stage |
| --- | --- | --- |
| `0` | Uniform buffer: the per-frame matrices | Vertex |
| `1` | Combined image sampler: the texture view and sampler | Fragment |

The **descriptor set layout** defines what each slot accepts. In `src/descriptorSets.cpp`, the new binding is the second entry in the layout:

~~~cpp
{.binding = textureBinding,
 .descriptorType = vk::DescriptorType::eCombinedImageSampler,
 .descriptorCount = 1,
 .stageFlags = vk::ShaderStageFlagBits::eFragment}
~~~

`textureBinding` is `1`. The type says **one view and sampler together**, `descriptorCount` says this binding holds one descriptor, and `stageFlags` makes it accessible to the fragment shader. We also add one combined image-sampler descriptor per frame slot to the **descriptor pool**. Each of the two frame slots has its own descriptor set and uniform buffer. Both sets reference the same image view and sampler.

The layout tells Vulkan **what belongs in the slot**. To actually fill it, `TextureImage::descriptorInfo()` packs the view and sampler handles into a `vk::DescriptorImageInfo`:

~~~cpp
return {.sampler = *_sampler, .imageView = *_view, .imageLayout = vk::ImageLayout::eShaderReadOnlyOptimal};
~~~

**`imageLayout` describes the layout the image will be in when sampled.** It doesn't transition the image. Sample 22 still runs the upload barrier from Episode 24, which transitions the image to `eShaderReadOnlyOptimal` before the draw. And the descriptor info doesn't contain the pixel bytes. They stay in image memory.

`DescriptorSets::writeTexture()` tells Vulkan **where to write** that information:

~~~cpp
const auto imageInfo = texture.descriptorInfo();
const vk::WriteDescriptorSet write{
    .dstSet = *set(frameIndex),
    .dstBinding = textureBinding,
    .descriptorCount = 1,
    .descriptorType = vk::DescriptorType::eCombinedImageSampler,
    .pImageInfo = &imageInfo};
_device.logicalDevice().updateDescriptorSets(write, {});
~~~

`dstSet` selects the set for `frameIndex`, and `dstBinding` selects binding `1`. The count and type match the layout, and `pImageInfo` points to the handle pair and layout we just prepared. `updateDescriptorSets` takes that write and an empty list of descriptor copies. In `main.cpp`, setup calls `writeTexture(frame, *_texture)` once for each frame slot. When drawing, `bindDescriptorSets()` binds the chosen set as set `0`. That single bind makes both the uniform buffer and the texture available to their shader stages.

## 4. Give the fragment shader a place to look

A **texture coordinate**, often called a **UV**, tells the shader *where* to sample the image. It's not a position on the screen and it's not a color. In this sample, the normalized coordinates `(0, 0)` and `(1, 1)` mark the top-left and bottom-right edges of the uploaded texture. They're positions in the image, not indices into its rows or columns.

Sample 21 stored each vertex as **`{position, color}`**. In sample 22's `main.cpp`, we add UVs without replacing those colors. Each entry is now **`{position, color, texCoord}`**:

{% raw %}
~~~cpp
inline static const std::array<TriangleVertex, 4> vertices = {{
    {{-0.5F, -0.5F}, {1.0F, 0.0F, 0.0F}, {0.0F, 1.0F}},
    {{0.5F, -0.5F}, {0.0F, 1.0F, 0.0F}, {1.0F, 1.0F}},
    {{0.5F, 0.5F}, {0.0F, 0.0F, 1.0F}, {1.0F, 0.0F}},
    {{-0.5F, 0.5F}, {1.0F, 1.0F, 1.0F}, {0.0F, 0.0F}}}};
~~~
{% endraw %}

The C++ struct describes **what we store**. The shader input describes **what this draw reads**. Sample 21 reads position at location `0` and color at location `1`. Sample 22 reads position at `0` and UV at `2`. The RGB values are still in the buffer, but this shader doesn't read location `1` because we want to show the photo without tinting it.

### Read the UV in the vertex shader

The MVP uniform buffer and position calculation haven't changed. The new input in `shader/shader.slang` is `texCoord`, a `float2` at **vertex input location 2**. It matches the C++ pipeline's description of the UV field:

~~~hlsl
struct VertexInput
{
    [[vk::location(0)]] float2 position;
    [[vk::location(2)]] float2 texCoord;
};
~~~

### Pass the UV to the fragment shader

We add `texCoord` to the vertex shader's output next to `SV_Position`:

~~~hlsl
struct VertexOutput
{
    float2 texCoord; // Interpolated across the triangle before fragment shading.
    float4 sv_position : SV_Position;
};
~~~

In `vertMain()`, pass the UV through as-is. The MVP matrices transform the **position**, not the UV:

~~~hlsl
output.texCoord = input.texCoord;
~~~

The GPU **interpolates** those corner UVs across each triangle. That gives each fragment its own place to look in the image.

### Declare the texture and sampler

We also add a `Sampler2D` declaration. In Slang, this type represents the combined image sampler, and `vk::binding(1, 0)` means **binding 1 in descriptor set 0**:

~~~hlsl
[[vk::binding(1, 0)]]
Sampler2D colorTexture;
~~~

These numbers mean different things: **vertex input location 2** supplies the UV; **descriptor binding 1** supplies the image view and sampler. The uniform buffer is still at binding 0.

### Sample a color in the fragment shader

Instead of returning an interpolated vertex color, `fragMain()` passes the interpolated UV to `Sample()`:

~~~hlsl
[shader("fragment")]
float4 fragMain(VertexOutput inVert) : SV_Target
{
    // UVs locate a color in the texture; they are not themselves the output color.
    return colorTexture.Sample(inVert.texCoord);
}
~~~

The sampler applies the filtering and addressing rules we set earlier. The returned `float4` is the color we write to the render target.

## The result

I used the [sculpture photo from the Vulkan tutorial](https://docs.vulkan.org/tutorial/latest/06_Texture_mapping/00_Images.html#_loading_an_image) ([original Pixabay link](https://pixabay.com/en/statue-sculpture-fig-historically-1275469/)) as `texture.jpg`. The GIF below is a recording of sample 22: the photo stays attached to the square panel because the **UVs belong to the vertices**. The panel's position on screen changes as it rotates, but each corner keeps the same place in the image.

![Recording of sample 22: a square panel textured with a sculpture photograph rotates against a nearly black background.]({{ '/assets/img/vulkan-image-sampler.gif' | relative_url }}){: width="960" height="720" .w-100 }

The **image** holds the texels, the **view** says which texels the shader can access, the **sampler** says how to read them, and the **descriptor** makes that pair available to the shader. The **UV** tells the shader where to look. Next time, we'll explore what changes when we sample the same image with different filtering settings.
