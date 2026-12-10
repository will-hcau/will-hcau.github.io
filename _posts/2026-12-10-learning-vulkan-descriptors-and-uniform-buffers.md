---
title: "Episode 23: Uniform Buffers and Descriptors — Move the Camera, Not the Vertices"
date: 2026-12-10 00:00:00 +0900
categories: [Vulkan]
tags: [vulkan, uniform-buffers, descriptors, shaders, c++]
description: "Give the vertex shader new camera matrices each frame, and see how the descriptor pool, layout, and sets connect those matrices to the draw."
image:
  path: /assets/img/vulkan-uniform-buffer-orbit.gif
  alt: A colored rectangle appears to rotate as the camera orbits it.
---

In [Episode 22]({% post_url 2026-12-07-learning-vulkan-coordinate-spaces %}), we followed a corner through model, world, view, and clip space. Now let's put that math to work. A shape that never changes on screen gets boring. I want to move the camera around the indexed rectangle and see it from different angles without rebuilding its vertex or index buffer.

The geometry can stay put. What changes each frame is the **view matrix**. But how does the vertex shader get the new matrix? That's the job of the **uniform buffer** and the **descriptor** that points to it.

This episode follows the Vulkan tutorial's [descriptor layout and buffer](https://docs.vulkan.org/tutorial/latest/05_Uniform_buffers/00_Descriptor_set_layout_and_buffer.html) and [descriptor pool and sets](https://docs.vulkan.org/tutorial/latest/05_Uniform_buffers/01_Descriptor_pool_and_sets.html) chapters. The code builds on `19_index_buffer` in [sample 20, `20_descriptor_and_uniform_buffer`](https://github.com/will-hcau/The_Journey_of_Learning_Vulkan/tree/main/src/basic/20_descriptor_and_uniform_buffer). The tutorial spins the model; in this sample we'll keep the model still and orbit the camera.

## The four pieces at a glance

| Piece | What it does |
| --- | --- |
| **Uniform buffer** | Holds the actual bytes for the Model, View, and Projection matrices. |
| **Descriptor set layout** | Defines what a set's numbered slots mean. Here, binding `0` must hold one uniform-buffer descriptor readable by the vertex shader. |
| **Descriptor pool** | Budgets the number of sets and the number of descriptors of each type that can be allocated. It doesn't store the matrices. |
| **Descriptor set** | Holds the actual resource references. In this sample its one descriptor names a uniform buffer and a byte range. |

![A pool and a shared layout allocate two sets. Each set has a binding-zero descriptor pointing to a separate uniform buffer.]({{ '/assets/img/vulkan-uniform-buffer-descriptors.svg' | relative_url }}){: width="840" height="390" .w-100 }

The part that finally clicked for me: **the pool counts slots, but the layout tells you what the slots mean.** A pool with room for one uniform-buffer descriptor and one combined image-sampler descriptor doesn't tell you which one belongs at binding `0`. Two layouts can use the same counts but put the two types at different bindings. The shader needs a layout that matches what it declares.

## 1. Uniform buffer: Store what can change

A vertex buffer holds *per-vertex* data, such as a corner's position and color. The MVP matrices are different: **every vertex in this draw uses the same matrices**. We store them once in a uniform buffer rather than repeating them in each vertex.

`TriangleExample` owns the data definition. The generic `UniformBuffer` helper doesn't know what a camera or a matrix is; it just owns a buffer and gives the app a way to update its bytes.

~~~cpp
struct UniformBufferObject
{
    alignas(16) glm::mat4 model;
    alignas(16) glm::mat4 view;
    alignas(16) glm::mat4 proj;
};
~~~

### Create one buffer per frame slot

In `TriangleExample::setup()`, we create one `UniformBuffer` for each of the two frame slots:

~~~cpp
for (uint32_t frame = 0; frame < framesInFlight; ++frame)
{
    _uniformBuffers[frame] =
        std::make_unique<UniformBuffer>(*_device, sizeof(UniformBufferObject));
    _descriptorSets->writeUniformBuffer(frame, *_uniformBuffers[frame]);
}
~~~

`*_device` gives the helper access to the logical device. `sizeof(UniformBufferObject)` is the size of the whole MVP block, not the size of one matrix. The first line inside the loop **creates the buffer**; the second tells the descriptor set where to find it. We'll come back to that descriptor write in section 4.

### Allocate, bind, and map the memory

The `UniformBuffer` constructor tells our shared `Buffer` class how the new buffer will be used and what kind of memory it needs:

~~~cpp
UniformBuffer::UniformBuffer(const Device& device, vk::DeviceSize size)
    : Buffer(device, size, vk::BufferUsageFlagBits::eUniformBuffer,
             vk::MemoryPropertyFlagBits::eHostVisible |
                 vk::MemoryPropertyFlagBits::eHostCoherent),
      _size(size),
      _mapped(mapMemory(size))
{
}
~~~

- `eUniformBuffer` declares that the buffer can be used through a uniform-buffer descriptor.
- `eHostVisible` lets the CPU map and write the memory. `eHostCoherent` means these writes don't need an explicit flush.

Underneath, the base class creates the Vulkan buffer handle, allocates compatible memory, and attaches that memory to the buffer:

~~~cpp
Buffer::Buffer(const Device& device, vk::DeviceSize size,
               vk::BufferUsageFlags usage, vk::MemoryPropertyFlags properties)
    : _device(device),
      _buffer(createBuffer(size, usage))
{
    _memory = allocateMemory(_buffer, properties);
    _buffer.bindMemory(*_memory, 0);
}
~~~

`createBuffer` passes the size and usage to `vk::BufferCreateInfo`. Then `allocateMemory` asks Vulkan for the buffer's memory requirements and picks a memory type that satisfies both those requirements and the requested properties. In `bindMemory`, the `0` places the buffer at the start of its memory allocation. **This binds memory to the buffer, not the buffer to a shader.**

Back in the `UniformBuffer` constructor, `mapMemory(size)` gives us a CPU pointer to the first `size` bytes of the allocation. We keep it mapped and write new matrices through that pointer each frame; there is no staging copy. We still wait for the frame slot's **fence** before writing, because coherent memory doesn't make it safe to overwrite bytes the GPU is still reading. We select the buffer with `frameIndex`, not the swapchain `imageIndex`.

## 2. Descriptor layout: Define the interface

In `DescriptorSets`, we declare the slot the shader expects. This doesn't choose a particular buffer.

~~~cpp
const vk::DescriptorSetLayoutBinding binding{
    .binding = uniformBinding,
    .descriptorType = vk::DescriptorType::eUniformBuffer,
    .descriptorCount = 1,
    .stageFlags = vk::ShaderStageFlagBits::eVertex};

const vk::DescriptorSetLayoutCreateInfo layoutInfo{
    .bindingCount = 1,
    .pBindings = &binding};

_layout = vk::raii::DescriptorSetLayout(_device.logicalDevice(), layoutInfo);
~~~

- `binding` is the shader's slot number. `uniformBinding` is `0`.
- `descriptorType` says the slot is a uniform buffer, not an image or another kind of resource.
- `descriptorCount` is how many descriptors are at **this binding**. It's one, not the number of matrices in the buffer. A descriptor array would use more.
- `stageFlags` says the vertex shader can access this binding. `bindingCount` and `pBindings` give Vulkan the list of bindings in the layout.

We also pass this layout to `vk::PipelineLayoutCreateInfo` with `setLayoutCount = 1` and `pSetLayouts` pointing to the layout handle. It is the first entry in that list, so the pipeline expects this interface at **set index `0`**.

## 3. Descriptor pool: Budget for all the sets

The layout described **one set**. Now the pool needs enough capacity for **both frame slots**:

~~~cpp
const vk::DescriptorPoolSize poolSize{
    .type = vk::DescriptorType::eUniformBuffer,
    .descriptorCount = framesInFlight};

const vk::DescriptorPoolCreateInfo poolInfo{
    .flags = vk::DescriptorPoolCreateFlagBits::eFreeDescriptorSet,
    .maxSets = framesInFlight,
    .poolSizeCount = 1,
    .pPoolSizes = &poolSize};

_pool = vk::raii::DescriptorPool(_device.logicalDevice(), poolInfo);
~~~

Here, `maxSets` is the number of set objects the pool can supply. The pool's `descriptorCount` is the **total** number of descriptors of the given type across those sets. For two frames, that's two sets and two uniform-buffer descriptors. `poolSizeCount` is one because we budget for just one descriptor **type**. If we added textures, we could add another pool-size entry. The `eFreeDescriptorSet` flag lets the RAII wrappers free the individual sets when they're destroyed.

## 4. Descriptor sets: Fill in the buffer references

Allocation needs both pieces: **which pool supplies the capacity** and **which layout each set must follow**.

~~~cpp
const std::vector<vk::DescriptorSetLayout> layouts(framesInFlight, *_layout);
const vk::DescriptorSetAllocateInfo allocateInfo{
    .descriptorPool = *_pool,
    .descriptorSetCount = framesInFlight,
    .pSetLayouts = layouts.data()};

_sets = vk::raii::DescriptorSets(_device.logicalDevice(), allocateInfo);
~~~

The vector repeats the **same layout handle** once per requested set. There aren't two separate layout objects. After allocating the sets, we write a different buffer reference into each set's binding `0`:

~~~cpp
const auto bufferInfo = buffer.descriptorInfo();
const vk::WriteDescriptorSet write{
    .dstSet = *set(frameIndex),
    .dstBinding = uniformBinding,
    .descriptorCount = 1,
    .descriptorType = vk::DescriptorType::eUniformBuffer,
    .pBufferInfo = &bufferInfo};

_device.logicalDevice().updateDescriptorSets(write, {});
~~~

`bufferInfo` contains the buffer handle, a byte offset of `0`, and a range of `sizeof(UniformBufferObject)`. `dstSet` chooses the set to update; `dstBinding` chooses the slot. We're writing one descriptor, and the array element defaults to zero. The empty second argument means there are no descriptor-copy operations.

The descriptor write happens during setup. On each draw, the app picks the current frame slot's set and the command-buffer helper binds it:

~~~cpp
commandBuffer.bindDescriptorSets(
    vk::PipelineBindPoint::eGraphics,
    *graphicsPipeline.layout(),
    0,
    descriptorSet,
    {});
~~~

`eGraphics` selects the graphics pipeline's bindings. The pipeline layout describes the interface, the `0` says where to place the set, and `descriptorSet` is the actual set handle for this frame. The final argument is empty because we aren't using dynamic offsets. **Both frame slots bind at shader set `0`**. The slot index chooses the set object; it doesn't change the shader's address.

## Move the camera around the rectangle

![The camera follows a circular path at a constant height and keeps looking at a stationary rectangle at the origin.]({{ '/assets/img/vulkan-uniform-buffer-camera-orbit.svg' | relative_url }}){: width="840" height="360" .w-100 }

The rectangle lies in the XY plane. We keep the camera at a fixed height along Z and use cosine and sine to move its X and Y around a circle. The angle increases with elapsed time, so the speed doesn't depend on the frame rate. At 90° per second, one orbit takes four seconds.

~~~cpp
const float angle = glm::radians(45.0F) + seconds * glm::radians(90.0F);
constexpr float radius = 2.8F;
constexpr float height = 2.0F;
const glm::vec3 eye(radius * std::cos(angle), radius * std::sin(angle), height);

const UniformBufferObject ubo{
    .model = glm::mat4(1.0F),
    .view = glm::lookAtRH(eye, glm::vec3(0.0F), glm::vec3(0.0F, 0.0F, 1.0F)),
    .proj = glm::perspectiveRH_ZO(glm::radians(45.0F), aspectRatio, 0.1F, 10.0F)};

_uniformBuffers[frameIndex]->update(&ubo);
~~~

The **model matrix is the identity**, so the rectangle doesn't move. `lookAtRH` takes the new eye position, the origin as the target, and +Z as the up hint. That makes the camera look inward as it moves. The projection uses the current swapchain aspect ratio and Vulkan's zero-to-one depth convention. We write these matrices only after the fence for this frame slot has signaled.

### What the vertex shader does

~~~hlsl
struct UniformBufferObject
{
    column_major float4x4 model;
    column_major float4x4 view;
    column_major float4x4 proj;
};

[[vk::binding(0, 0)]]
ConstantBuffer<UniformBufferObject> ubo;

[shader("vertex")]
VertexOutput vertMain(VertexInput input)
{
    VertexOutput output;
    const float4 localPosition = float4(input.position, 0.0, 1.0);
    output.sv_position = mul(ubo.proj, mul(ubo.view, mul(ubo.model, localPosition)));
    output.color = input.color;
    return output;
}
~~~

In Slang, `vk::binding` takes **binding number, then set index**. Both are zero here. The vertex shader makes a 3D position by giving the rectangle's XY vertex a Z of zero, then applies **Model → View → Projection** to produce its clip-space position. Color is passed through; the fragment shader doesn't need to change.

The C++ and Slang structs must agree on the **byte layout**, not just the field names. The sample uses `alignas(16)` on the C++ matrices and declares the shader matrices as `column_major`. `sizeof(UniformBufferObject)` tells the app how many bytes to allocate and copy; it doesn't verify that the shader reads those bytes the same way. A member's offset is measured **inside** the uniform block, while the descriptor's offset tells the shader where the **whole block** starts in the buffer.

## Result: A rectangle that appears to rotate

![Recording of sample 20: a colored rectangle appears to rotate as the camera orbits it]({{ '/assets/img/vulkan-uniform-buffer-orbit.gif' | relative_url }}){: width="600" height="450" .w-100 }

Captured from sample 20 running in WSL. The loop shows one four-second camera orbit.

The same vertices and indices are used for every draw. What changes is the camera's view matrix, not the rectangle's geometry. **Update the uniform buffer to change the data. Bind a different descriptor set to choose a different buffer.** Keeping those two jobs separate is what lets the same shader follow a moving camera without rebuilding the pipeline.
