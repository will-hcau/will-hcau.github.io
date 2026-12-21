---
title: "Episode 24: Vulkan Images — From a JPEG to a Shader-Readable Texture"
date: 2026-12-19 00:00:00 +0900
categories: [Vulkan]
tags: [vulkan, textures, images, staging-buffer, synchronization, c++]
description: "Decode a JPEG, upload its pixels through a staging buffer, and use two image barriers to prepare it for the fragment shader."
---

So far, our rectangle has been colored by its four vertices. The fragment shader gets a smoothly interpolated color across each triangle. It works, but four colors won't give us much detail. To put a photograph on the rectangle, we need to load an image and eventually let the fragment shader sample it.

We'll follow the Vulkan tutorial's [Images chapter](https://docs.vulkan.org/tutorial/latest/06_Texture_mapping/00_Images.html) using my [21_images sample](https://github.com/will-hcau/The_Journey_of_Learning_Vulkan/tree/main/src/basic/21_images). Our work has two parts

1. Decode the file into pixels and copy them into a staging buffer.
2. Copy those pixels into a Vulkan image and prepare it for fragment-shader reads.

Sample 21 stops at the upload. Its vertices still contain only **position and RGB color**, and its shader still displays those colors. There's no texture descriptor or UV yet.

## 1. Load the pixels

I use the open-source `stb_image` library. You can get the single header from the [official stb_image.h repository](https://github.com/nothings/stb/blob/master/stb_image.h) or [download the raw header](https://raw.githubusercontent.com/nothings/stb/master/stb_image.h). Place it in your project's include path. In `src/textureImage.cpp`, the implementation macro goes before the header.

~~~cpp
#define STB_IMAGE_IMPLEMENTATION
#include <stb_image.h>
~~~

This includes the function definitions in this translation unit. Define the macro in only one source file in the program.

The `TextureImage` constructor starts by loading the file.

~~~cpp
int width = 0, height = 0, sourceChannels = 0;
const std::string filename = path.string();
std::unique_ptr<stbi_uc, decltype(&stbi_image_free)> pixels(
    stbi_load(filename.c_str(), &width, &height, &sourceChannels, 0),
    &stbi_image_free);
if (!pixels)
    throw std::runtime_error("failed to load texture: " + filename);
if (width <= 0 || height <= 0)
    throw std::runtime_error("invalid texture dimensions");
~~~

The five arguments to `stbi_load` tell the library what to read and where to report the result.

- `filename.c_str()` is the file path as a C string.
- `&width` and `&height` point to variables that receive the dimensions in pixels.
- `&sourceChannels` receives the number of channels in the source image.
- The final `0` asks for the original number of channels. A nonzero value requests a specific output channel count.

The returned pointer addresses decoded bytes. A null pointer means loading failed. The `unique_ptr` owns the allocation and uses the supplied `stbi_image_free` function to release it.

### What do the bytes look like?

A JPEG is compressed on disk. After decoding, the pixels are laid out row by row. An 8-bit RGB pixel has three bytes, one each for red, green and blue. RGBA adds a fourth byte for alpha.

![A 3 by 2 image mapped to six consecutive RGBA pixel groups]({{ '/assets/img/vulkan-image-pixel-memory.svg' | relative_url }}){: width="840" height="340" .w-100 }

For the RGBA example in the diagram, pixel `(x, y)` starts at byte offset `(y * width + x) * 4`. The first row occupies bytes 0 through 11 and the second occupies bytes 12 through 23. This is the CPU's decoded array. An optimally tiled Vulkan image can use a different internal arrangement.

### RGB or RGBA?

Our implementation keeps RGB when the device supports the corresponding format for sampling and transfer. It keeps RGBA too. For other channel counts, or unsupported RGB, it loads the file again as RGBA.

~~~cpp
int outputChannels = sourceChannels;
if (sourceChannels == STBI_rgb_alpha ||
    (sourceChannels == STBI_rgb && supportsFormat(decodedFormat(STBI_rgb))))
{
    _format = decodedFormat(outputChannels);
}
else
{
    outputChannels = STBI_rgb_alpha;
    pixels.reset(stbi_load(filename.c_str(), &width, &height,
                           &sourceChannels, outputChannels));
    if (!pixels)
        throw std::runtime_error("failed to convert texture: " + filename);
    _format = decodedFormat(outputChannels);
}
if (!supportsFormat(_format))
    throw std::runtime_error("texture format does not support sampling and transfer");
~~~

`STBI_rgb` is three channels and `STBI_rgb_alpha` is four. The last argument of the second `stbi_load` requests RGBA. If the source has no alpha, the library supplies 255. The reported `sourceChannels` still describes the source, so we use `outputChannels` to calculate the byte count.

`decodedFormat` maps the channel count to a Vulkan format, such as `eR8G8B8Srgb` or `eR8G8B8A8Srgb`. The `supportsFormat` helper asks `getFormatProperties` about optimal tiling and checks for both `eSampledImage` and `eTransferDst`. If the selected format lacks either feature, we stop.

## 2. Fill the staging buffer

We now have pixels in CPU memory. We want the GPU to read a device-local image during rendering. A staging buffer gives the CPU a place to write the bytes before the GPU copies them to the image.

~~~cpp
const auto imageWidth = static_cast<uint32_t>(width);
const auto imageHeight = static_cast<uint32_t>(height);
const vk::DeviceSize size = vk::DeviceSize(imageWidth) * imageHeight * outputChannels;
StagingBuffer staging(device, pixels.get(), size);
pixels.reset();
~~~

The size is width × height × bytes per pixel. Converting the width to `vk::DeviceSize` makes the multiplication use Vulkan's size type. The staging constructor takes the device, the pointer to the decoded bytes and their size in bytes. Once it returns, `pixels.reset()` releases the original allocation.

Here is the constructor in `src/buffer.cpp`.

~~~cpp
StagingBuffer::StagingBuffer(const Device& device, const void* data, vk::DeviceSize size)
    : Buffer(device, size, vk::BufferUsageFlagBits::eTransferSrc,
             vk::MemoryPropertyFlagBits::eHostVisible | vk::MemoryPropertyFlagBits::eHostCoherent)
{
    void* mapped = mapMemory(size);
    std::memcpy(mapped, data, static_cast<std::size_t>(size));
    unmapMemory();
}
~~~

The base `Buffer` constructor creates the buffer and binds its memory. `eTransferSrc` allows the buffer to be a copy source. `eHostVisible` allows the CPU to map the memory, and `eHostCoherent` removes the need to explicitly flush these CPU writes.

`mapMemory(size)` maps the requested number of bytes starting at offset zero. `memcpy` takes the destination pointer, source pointer and byte count. Finally, `unmapMemory()` ends the mapping. The pixels are now in the staging buffer.

## 3. Create the destination image

A Vulkan image has dimensions and a format. With optimal tiling, the device can choose how to arrange its texels internally. A texel is an element of a texture image.

~~~cpp
const vk::ImageCreateInfo imageInfo{
    .imageType = vk::ImageType::e2D,
    .format = _format,
    .extent = {imageWidth, imageHeight, 1},
    .mipLevels = 1,
    .arrayLayers = 1,
    .samples = vk::SampleCountFlagBits::e1,
    .tiling = vk::ImageTiling::eOptimal,
    .usage = vk::ImageUsageFlagBits::eTransferDst | vk::ImageUsageFlagBits::eSampled,
    .sharingMode = vk::SharingMode::eExclusive,
    .initialLayout = vk::ImageLayout::eUndefined};

_image = vk::raii::Image(device.logicalDevice(), imageInfo);
~~~

The image constructor takes the logical device and the image description. The fields in that description tell Vulkan how we'll use the image.

- `e2D` selects a 2D image. `extent` gives its width, height and depth. The depth is 1 for a 2D image.
- `format` must match the decoded pixel bytes. `eOptimal` lets the device choose the internal arrangement.
- `mipLevels` and `arrayLayers` are both 1. We have one resolution level and one layer. `e1` selects one sample per texel.
- `eTransferDst` permits a copy into the image. `eSampled` permits shader sampling.
- `eExclusive` uses exclusive queue-family ownership. This sample uploads and renders on the graphics queue.
- `eUndefined` means we don't need any initial contents preserved.

Creating the image handle doesn't allocate its backing memory. We do that next.

~~~cpp
const auto requirements = _image.getMemoryRequirements();
_memory = vk::raii::DeviceMemory(device.logicalDevice(), vk::MemoryAllocateInfo{
    .allocationSize = requirements.size,
    .memoryTypeIndex = findImageMemory(device, requirements.memoryTypeBits)});
_image.bindMemory(*_memory, 0);
~~~

`getMemoryRequirements()` reports the required allocation size and a bit mask of compatible memory types. The size can differ from the decoded byte count. `findImageMemory` takes the device and that mask, then picks a compatible type with `eDeviceLocal`. The memory constructor takes the device and allocation description. `bindMemory` attaches the allocation to the image at byte offset `0`.

## 4. Record the upload

Creating resources doesn't copy data. We record commands, then submit them to the GPU queue. The upload needs a layout transition before the copy and another before shader reads.

~~~cpp
vk::raii::CommandPool pool(device.logicalDevice(), vk::CommandPoolCreateInfo{
    .flags = vk::CommandPoolCreateFlagBits::eTransient,
    .queueFamilyIndex = *device.queueFamilies().graphicsAndPresent});
auto commands = vk::raii::CommandBuffers(device.logicalDevice(), vk::CommandBufferAllocateInfo{
    .commandPool = *pool, .level = vk::CommandBufferLevel::ePrimary, .commandBufferCount = 1});
const auto& cmd = commands.front();

cmd.begin({.flags = vk::CommandBufferUsageFlagBits::eOneTimeSubmit});
transition(cmd, vk::ImageLayout::eUndefined, vk::ImageLayout::eTransferDstOptimal);
copyFrom(cmd, staging.handle(), imageWidth, imageHeight);
transition(cmd, vk::ImageLayout::eTransferDstOptimal, vk::ImageLayout::eShaderReadOnlyOptimal);
cmd.end();

device.graphicsQueue().submit(vk::SubmitInfo{.commandBufferCount = 1, .pCommandBuffers = &*cmd}, nullptr);
device.graphicsQueue().waitIdle();
~~~

The pool belongs to the queue family specified by `queueFamilyIndex`. `eTransient` hints that its command buffers will be short-lived. The allocation description names the pool, requests one primary command buffer and lets us submit it directly to the queue.

`begin` starts recording with the one-time-submit hint. Each `transition` takes the command buffer, old layout and new layout. Between them, `copyFrom` takes the command buffer, staging buffer and image dimensions. `end` finishes recording.

`submit` receives a description of the one command buffer to execute. The null second argument means we aren't supplying a fence. In this example, `waitIdle()` waits for the queue to finish before the local staging buffer and command pool are destroyed. For many uploads, a fence can let us track individual submissions without waiting for the whole queue.

### What does the copy command take?

~~~cpp
void TextureImage::copyFrom(const vk::raii::CommandBuffer& cmd, const vk::raii::Buffer& buffer,
                     uint32_t width, uint32_t height) const
{
    const vk::BufferImageCopy region{
        .imageSubresource = {.aspectMask = vk::ImageAspectFlagBits::eColor, .layerCount = 1},
        .imageExtent = {width, height, 1}};
    cmd.copyBufferToImage(*buffer, *_image, vk::ImageLayout::eTransferDstOptimal, region);
}
~~~

`copyBufferToImage` takes the source buffer, destination image, layout the image will be in during the copy, and the copy region. The region selects the color aspect and one layer. Its extent gives the width, height and depth to copy. The default zero offsets start at the beginning of the buffer and image. Zero `bufferRowLength` and `bufferImageHeight` tell Vulkan to use tightly packed rows and slices for the region.

The layout argument describes the required layout. Passing it to the copy command doesn't perform the transition. The first barrier does that.

## 5. Understand the two image barriers

Why can't we just record the copy and then sample the image? GPU commands can overlap as they run. Recording the copy first does not by itself guarantee that the fragment shader sees the pixels written by the copy. Even on the same queue, we need to tell Vulkan about this dependency.

There is also the image layout. The copy needs the image in `eTransferDstOptimal`. The shader will read it in `eShaderReadOnlyOptimal`. A transition tells Vulkan to prepare the image for the next use, which may involve internal work on the image.

A barrier connects these two needs. It specifies which earlier operation must finish for the relevant later access and makes the earlier writes visible to that access. For our upload, the first barrier prepares the new image for the copy. The second connects the transfer write to the fragment shader read and changes the layout for sampling. Without the required transition and dependency, the shader cannot safely read the uploaded pixels.

![Pixel data moves from CPU memory to the staging buffer and Vulkan image; the timeline below shows the barriers and shader read]({{ '/assets/img/vulkan-image-layout-barriers.svg' | relative_url }}){: width="840" height="540" .w-100 }

Read the diagram from left to right. The top row follows the pixels from CPU memory to the staging buffer and then into the Vulkan image. The layout band and the two lanes below show how the GPU uses that image during and after the copy. Barrier 1 prepares the image for the transfer write. The gold arrow crosses barrier 2 from the copy to the fragment read. It represents the dependency that makes the copied pixels visible to that read.

### Start with the fields shared by both barriers

~~~cpp
vk::ImageMemoryBarrier2 barrier{
    .oldLayout = oldLayout,
    .newLayout = newLayout,
    .srcQueueFamilyIndex = VK_QUEUE_FAMILY_IGNORED,
    .dstQueueFamilyIndex = VK_QUEUE_FAMILY_IGNORED,
    .image = *_image,
    .subresourceRange = {.aspectMask = vk::ImageAspectFlagBits::eColor,
                         .levelCount = 1, .layerCount = 1}};
~~~

`oldLayout` and `newLayout` name the layouts before and after the transition. `image` selects the image. `subresourceRange` selects its color data, one mip level and one array layer, starting at level and layer zero. Both queue-family indices are ignored because we aren't transferring ownership between families.

The remaining fields answer two questions. **Which GPU stage performs the operation? What kind of memory access does it make?** The `src` fields describe the earlier work and the `dst` fields describe the later work.

### Barrier 1: Prepare for the copy

~~~cpp
if (oldLayout == vk::ImageLayout::eUndefined &&
    newLayout == vk::ImageLayout::eTransferDstOptimal)
{
    barrier.srcStageMask = vk::PipelineStageFlagBits2::eTopOfPipe;
    barrier.dstStageMask = vk::PipelineStageFlagBits2::eTransfer;
    barrier.dstAccessMask = vk::AccessFlagBits2::eTransferWrite;
}
~~~

The image has no contents we need to preserve. `eUndefined` allows the transition to discard them. We use `eTopOfPipe` as the source stage here and leave the source access mask empty. There is no earlier image write to wait for in this fresh upload.

The destination stage is `eTransfer` and the destination access is `eTransferWrite`. Together they identify the copy that will write the pixels. After the transition, the image is in `eTransferDstOptimal`.

### Barrier 2: Make the copied pixels visible to the shader

~~~cpp
else if (oldLayout == vk::ImageLayout::eTransferDstOptimal &&
         newLayout == vk::ImageLayout::eShaderReadOnlyOptimal)
{
    barrier.srcStageMask = vk::PipelineStageFlagBits2::eTransfer;
    barrier.srcAccessMask = vk::AccessFlagBits2::eTransferWrite;
    barrier.dstStageMask = vk::PipelineStageFlagBits2::eFragmentShader;
    barrier.dstAccessMask = vk::AccessFlagBits2::eShaderRead;
}
else
    throw std::invalid_argument("unsupported image layout transition");
~~~

Now there is a write to account for. The source stage and access identify the transfer that wrote the image. The destination stage and access identify the fragment shader that will read it. The barrier establishes the memory dependency between them and changes the layout to `eShaderReadOnlyOptimal`.

If another shader stage also sampled the image, the destination stage mask would need to include it. This helper handles only the two transitions shown and throws for any other pair.

Finally, we record the barrier.

~~~cpp
cmd.pipelineBarrier2(vk::DependencyInfo{
    .imageMemoryBarrierCount = 1,
    .pImageMemoryBarriers = &barrier});
~~~

`DependencyInfo` supplies the number of image barriers and a pointer to them. `pipelineBarrier2` records the dependency in the command buffer using Vulkan Synchronization 2. The GPU handles it when the submitted commands execute.

The sequence is **prepare for transfer → copy → prepare for shader read**. The second barrier makes the copied data ready for the specified shader access. It doesn't tell the shader which image to sample.

## What do we have after the upload?

Once the queue finishes, the device-local image contains the decoded pixels and is in the shader-read-only layout. We can release the staging buffer.

The image is ready to be sampled, but sample 21 doesn't sample it. In [Episode 25]({% post_url 2026-12-21-learning-vulkan-image-samplers %}), we'll create an image view and sampler, give the fragment shader a descriptor that references them, and add texture coordinates without removing the vertex colors.
